import { lazy, Suspense, useEffect, useState } from "react";
import HeroPage from "./components/pages/HeroPage";
import Features from "./components/pages/Features";
import HowItWorks from "./components/pages/Instruction";
import SetupPage from "./components/pages/SetUpPage";
import BoothPage from "./components/pages/BoothPage";
import RestoreSession from "./components/pages/RestoreSession";
// Duo mode (live video library) is only downloaded when someone uses it.
const DuoHostBooth = lazy(() => import("./components/pages/DuoPages").then((m) => ({ default: m.DuoHostBooth })));
const JoinPage = lazy(() => import("./components/pages/DuoPages").then((m) => ({ default: m.JoinPage })));
// Take-turns duo pages.
const PassFirstBooth = lazy(() => import("./components/pages/PassPages").then((m) => ({ default: m.PassFirstBooth })));
const FinishPage = lazy(() => import("./components/pages/PassPages").then((m) => ({ default: m.FinishPage })));
import { clearJoinFromUrl, forgetRoomCode, joinCodeFromUrl } from "./duo/protocol";
import { passIdFromUrl } from "./pass/client";
import { loadPageState, savePageState } from "./booth/persist";
import Footer from "./components/layout/Footer";
import type { BoothConfig } from "./booth/types";
import { DEFAULT_FRAME_ID, getFrame } from "./booth/config/frames";
import { BRAND } from "./brand";

type Page = "home" | "setup" | "booth" | "join" | "finish";
/** What survives a refresh (this tab only): the page you were on + your setup. */
type SavedPage = { page: "setup" | "booth"; config: BoothConfig };

const defaultFrame = getFrame(DEFAULT_FRAME_ID);
const defaultConfig: BoothConfig = {
  frameId: defaultFrame.id,
  count: defaultFrame.counts[0],
  themeId: defaultFrame.defaultTheme,
};
const DARK_KEY = `${BRAND.slug}.dark`;

/** On-device key for a booth session (so a refresh brings your photos back). */
const sessionKey = (c: BoothConfig) =>
  `booth:${c.duo ? "live" : c.pass ? "pass" : "solo"}:${c.frameId}:${c.count}:${c.themeId}`;

function App() {
  // Opened from a duo invite link (?join=CODE)? Go straight to the join screen.
  const [joinCode] = useState(joinCodeFromUrl);
  // Opened from a take-turns link (?finish=ID)? Go straight to finishing the strip.
  const [finishId] = useState(passIdFromUrl);
  // Refreshed while in setup or the booth? Go back there.
  const [saved] = useState(() => (joinCode || finishId ? null : loadPageState<SavedPage>()));
  const [page, setPage] = useState<Page>(joinCode ? "join" : finishId ? "finish" : (saved?.page ?? "home"));
  const [boothConfig, setBoothConfig] = useState<BoothConfig>(saved?.config ?? defaultConfig);
  const [dark, setDark] = useState(() => {
    try {
      return localStorage.getItem(DARK_KEY) === "1";
    } catch {
      return false;
    }
  });

  // Lets Tailwind `dark:` utilities follow the in-app toggle (and remember it).
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    try {
      localStorage.setItem(DARK_KEY, dark ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [dark]);

  // Remember the current page so a refresh lands you back here.
  useEffect(() => {
    savePageState<SavedPage>(page === "setup" || page === "booth" ? { page, config: boothConfig } : null);
  }, [page, boothConfig]);

  const go = (next: Page) => {
    if (next !== "join" && next !== "finish") clearJoinFromUrl();
    if (next !== "booth") forgetRoomCode(); // leaving the booth ends a live-duo room
    setPage(next);
    window.scrollTo({ top: 0 });
  };
  const toggleDark = () => setDark((d) => !d);
  const common = { dark, onToggleDark: toggleDark, onBack: () => go("setup"), onHome: () => go("home") };

  if (page === "setup") {
    return (
      <SetupPage
        dark={dark}
        onToggleDark={toggleDark}
        onBack={() => go("home")}
        initial={boothConfig}
        onOpenCamera={(config) => {
          forgetRoomCode(); // a new booth gets a new live-duo room
          setBoothConfig(config);
          go("booth");
        }}
      />
    );
  }

  if (page === "join" && joinCode) {
    return (
      <Suspense fallback={null}>
        <JoinPage code={joinCode} dark={dark} onToggleDark={toggleDark} onHome={() => go("home")} />
      </Suspense>
    );
  }

  if (page === "finish" && finishId) {
    return (
      <Suspense fallback={null}>
        <FinishPage id={finishId} dark={dark} onToggleDark={toggleDark} onHome={() => go("home")} />
      </Suspense>
    );
  }

  if (page === "booth") {
    const key = sessionKey(boothConfig);
    return (
      <Suspense fallback={null}>
        <RestoreSession key={key} storageKey={key}>
          {(restored) =>
            boothConfig.pass ? (
              <PassFirstBooth {...common} config={boothConfig} persistKey={key} restored={restored} />
            ) : boothConfig.duo ? (
              <DuoHostBooth {...common} config={boothConfig} persistKey={key} restored={restored} />
            ) : (
              <BoothPage {...common} config={boothConfig} persistKey={key} restored={restored} />
            )
          }
        </RestoreSession>
      </Suspense>
    );
  }

  return (
    <div>
      <HeroPage dark={dark} onToggleDark={toggleDark} onStartBooth={() => go("setup")} />
      <Features dark={dark} />
      <HowItWorks dark={dark} />
      <Footer dark={dark} />
    </div>
  );
}

export default App;
