import { useEffect, useState } from "react";
import { HeartHandshake, LoaderCircle } from "lucide-react";
import { cameraConstraints } from "../../hooks/useCamera";
import type { BoothConfig } from "../../booth/types";
import { boothPalette } from "../../booth/ui";
import { useDuoSession } from "../../duo/useDuoSession";
import Logo from "../layout/Logo";
import BoothPage from "./BoothPage";

interface CommonProps {
  dark: boolean;
  onToggleDark: () => void;
  onHome: () => void;
}

/** Host side: the normal booth plus a live connection waiting for the friend. */
export function DuoHostBooth({ config, onBack, ...rest }: CommonProps & { config: BoothConfig; onBack: () => void }) {
  const duo = useDuoSession("host");
  return <BoothPage {...rest} config={config} onBack={onBack} duo={duo} />;
}

/** Guest side: opened from the invite link (?join=CODE). */
export function JoinPage({ code, dark, onToggleDark, onHome }: CommonProps & { code: string }) {
  const duo = useDuoSession("guest", code);
  const p = boothPalette(dark);

  // Start the camera right away (permission prompt + warm-up) while connecting,
  // instead of after — saves seconds before you see each other.
  const [warm, setWarm] = useState<{ stream: MediaStream | null } | null>(null);
  useEffect(() => {
    let alive = true;
    let stream: MediaStream | null = null;
    const request = navigator.mediaDevices?.getUserMedia
      ? navigator.mediaDevices.getUserMedia(cameraConstraints("user"))
      : Promise.reject(new Error("no camera"));
    request
      .then((s) => {
        if (!alive) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        setWarm({ stream: s });
      })
      .catch(() => alive && setWarm({ stream: null })); // the booth shows the camera error
    return () => {
      alive = false;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // Start the video call as soon as the camera is ready (in parallel with the booth loading).
  const { setLocalStream } = duo;
  useEffect(() => {
    if (warm?.stream) setLocalStream(warm.stream);
  }, [warm, setLocalStream]);

  // Once the host sends their setup (and the camera is ready), drop the guest into the same booth.
  if (duo.hello && warm) {
    return (
      <BoothPage
        dark={dark}
        onToggleDark={onToggleDark}
        config={duo.hello.config}
        onBack={onHome}
        onHome={onHome}
        duo={duo}
        initialStream={warm.stream}
      />
    );
  }

  const failed = duo.status === "error" || duo.status === "disconnected";

  return (
    <div
      className="flex min-h-[100dvh] flex-col items-center justify-center gap-8 px-6 text-center"
      style={{ fontFamily: "'Outfit', sans-serif", backgroundColor: p.bg, color: p.text }}
    >
      <button type="button" onClick={onHome}>
        <Logo size={32} dark={dark} />
      </button>

      <div className="flex max-w-sm flex-col items-center gap-4">
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-red-50 text-red-600 dark:bg-red-950 dark:text-red-400">
          <HeartHandshake size={30} />
        </span>
        <h1 className="text-3xl leading-tight" style={{ fontWeight: 800 }}>
          You're invited to a live photobooth
        </h1>
        <p className="text-sm leading-relaxed" style={{ color: p.sub }}>
          Your friend is waiting in the booth. You'll see each other live and pose together — every photo
          captures you both, side by side.
        </p>

        {failed ? (
          <>
            <p className="rounded-2xl border px-4 py-3 text-sm" style={{ borderColor: p.border, backgroundColor: p.panel }}>
              {duo.error ?? "Couldn't connect to your friend."}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="rounded-full bg-red-600 px-6 py-3 text-sm text-white transition-colors hover:bg-red-700"
                style={{ fontWeight: 700 }}
              >
                Try again
              </button>
              <button
                type="button"
                onClick={onHome}
                className="rounded-full border px-6 py-3 text-sm"
                style={{ borderColor: p.border, fontWeight: 600 }}
              >
                Go to homepage
              </button>
            </div>
          </>
        ) : (
          <p className="flex items-center gap-2 text-sm" style={{ color: p.sub, fontWeight: 600 }}>
            <LoaderCircle size={16} className="animate-spin text-red-600" />
            Connecting to your friend…
          </p>
        )}

        <p className="text-xs" style={{ color: p.sub }}>
          Your browser will ask to use the camera — tap Allow. Video goes straight between your two phones.
        </p>
      </div>
    </div>
  );
}
