import { useEffect, useState } from "react";
import HeroPage from "./components/pages/HeroPage";
import Features from "./components/pages/Features";
import HowItWorks from "./components/pages/Instruction";
import SetupPage from "./components/pages/SetUpPage";
import BoothPage from "./components/pages/BoothPage";
import { DuoHostBooth, JoinPage } from "./components/pages/DuoPages";
import { clearJoinFromUrl, joinCodeFromUrl } from "./duo/protocol";
import Footer from "./components/layout/Footer";
import type { BoothConfig } from "./booth/types";
import { DEFAULT_FRAME_ID, getFrame } from "./booth/config/frames";

type Page = "home" | "setup" | "booth" | "join";

const defaultFrame = getFrame(DEFAULT_FRAME_ID);

function App() {
  // Opened from a duo invite link (?join=CODE)? Go straight to the join screen.
  const [joinCode] = useState(joinCodeFromUrl);
  const [page, setPage] = useState<Page>(joinCode ? "join" : "home");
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
    if (next !== "join") clearJoinFromUrl();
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
    return <JoinPage code={joinCode} dark={dark} onToggleDark={toggleDark} onHome={() => go("home")} />;
  }

  if (page === "booth" && boothConfig.duo) {
    return (
      <DuoHostBooth
        key={`duo-${boothConfig.frameId}-${boothConfig.count}-${boothConfig.themeId}`}
        dark={dark}
        onToggleDark={toggleDark}
        config={boothConfig}
        onBack={() => go("setup")}
        onHome={() => go("home")}
      />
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
