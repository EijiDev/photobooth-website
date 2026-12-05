import { lazy, Suspense, useEffect, useState } from "react";
import HeroPage from "./components/pages/HeroPage";
import Features from "./components/pages/Features";
import HowItWorks from "./components/pages/Instruction";
import SetupPage from "./components/pages/SetUpPage";
import BoothPage from "./components/pages/BoothPage";
// Duo mode (live video library) is only downloaded when someone uses it.
const DuoHostBooth = lazy(() => import("./components/pages/DuoPages").then((m) => ({ default: m.DuoHostBooth })));
const JoinPage = lazy(() => import("./components/pages/DuoPages").then((m) => ({ default: m.JoinPage })));
// Take-turns duo pages.
const PassFirstBooth = lazy(() => import("./components/pages/PassPages").then((m) => ({ default: m.PassFirstBooth })));
const FinishPage = lazy(() => import("./components/pages/PassPages").then((m) => ({ default: m.FinishPage })));
import { clearJoinFromUrl, joinCodeFromUrl } from "./duo/protocol";
import { passIdFromUrl } from "./pass/client";
import Footer from "./components/layout/Footer";
import type { BoothConfig } from "./booth/types";
import { DEFAULT_FRAME_ID, getFrame } from "./booth/config/frames";

type Page = "home" | "setup" | "booth" | "join" | "finish";

const defaultFrame = getFrame(DEFAULT_FRAME_ID);

function App() {
  // Opened from a duo invite link (?join=CODE)? Go straight to the join screen.
  const [joinCode] = useState(joinCodeFromUrl);
  // Opened from a take-turns link (?finish=ID)? Go straight to finishing the strip.
  const [finishId] = useState(passIdFromUrl);
  const [page, setPage] = useState<Page>(joinCode ? "join" : finishId ? "finish" : "home");
  const [dark, setDark] = useState(false);
  const [boothConfig, setBoothConfig] = useState<BoothConfig>({
    frameId: defaultFrame.id,
    count: defaultFrame.counts[0],
    themeId: defaultFrame.defaultTheme,
  });

  // Lets Tailwind `dark:` utilities follow the in-app toggle.
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  const go = (next: Page) => {
    if (next !== "join" && next !== "finish") clearJoinFromUrl();
    setPage(next);
    window.scrollTo({ top: 0 });
  };
  const toggleDark = () => setDark((d) => !d);

  if (page === "setup") {
    return (
      <SetupPage
        dark={dark}
        onToggleDark={toggleDark}
        onBack={() => go("home")}
        initial={boothConfig}
        onOpenCamera={(config) => {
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

  if (page === "booth" && boothConfig.pass) {
    return (
      <Suspense fallback={null}>
        <PassFirstBooth
          key={`pass-${boothConfig.frameId}-${boothConfig.count}-${boothConfig.themeId}`}
          dark={dark}
          onToggleDark={toggleDark}
          config={boothConfig}
          onBack={() => go("setup")}
          onHome={() => go("home")}
        />
      </Suspense>
    );
  }

  if (page === "booth" && boothConfig.duo) {
    return (
      <Suspense fallback={null}>
      <DuoHostBooth
        key={`duo-${boothConfig.frameId}-${boothConfig.count}-${boothConfig.themeId}`}
        dark={dark}
        onToggleDark={toggleDark}
        config={boothConfig}
        onBack={() => go("setup")}
        onHome={() => go("home")}
      />
      </Suspense>
    );
  }

  if (page === "booth") {
    return (
      <BoothPage
        key={`${boothConfig.frameId}-${boothConfig.count}-${boothConfig.themeId}`}
        dark={dark}
        onToggleDark={toggleDark}
        config={boothConfig}
        onBack={() => go("setup")}
        onHome={() => go("home")}
      />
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
