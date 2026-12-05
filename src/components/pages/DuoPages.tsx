import { useEffect, useState, type ReactNode } from "react";
import { HeartHandshake, LoaderCircle } from "lucide-react";
import { cameraConstraints } from "../../hooks/useCamera";
import type { BoothConfig } from "../../booth/types";
import type { RestoredSession } from "../../booth/persist";
import { rememberedRoomCode } from "../../duo/protocol";
import { boothPalette } from "../../booth/ui";
import { useDuoSession } from "../../duo/useDuoSession";
import Logo from "../layout/Logo";
import BoothPage from "./BoothPage";

interface CommonProps {
  dark: boolean;
  onToggleDark: () => void;
  onHome: () => void;
}

/** Show help + retry if joining takes longer than this. */
const JOIN_TIMEOUT_MS = 20_000;

type Palette = ReturnType<typeof boothPalette>;

function Status({ p, children }: { p: Palette; children: ReactNode }) {
  return (
    <p className="flex items-center gap-2 text-sm" style={{ color: p.sub, fontWeight: 600 }}>
      <LoaderCircle size={16} className="shrink-0 animate-spin text-red-600" />
      {children}
    </p>
  );
}

function Notice({ p, children }: { p: Palette; children: ReactNode }) {
  return (
    <p
      className="rounded-2xl border px-4 py-3 text-left text-sm leading-relaxed"
      style={{ borderColor: p.border, backgroundColor: p.panel }}
      role="status"
    >
      {children}
    </p>
  );
}

function Actions({ p, onHome }: { p: Palette; onHome: () => void }) {
  return (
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
  );
}

/** Host side: the normal booth plus a live connection waiting for the friend. */
export function DuoHostBooth({
  config,
  onBack,
  ...rest
}: CommonProps & { config: BoothConfig; onBack: () => void; persistKey?: string; restored?: RestoredSession | null }) {
  // Same room after a refresh → the friend's link keeps working and they reconnect.
  const [room] = useState(rememberedRoomCode);
  const duo = useDuoSession("host", room);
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

  // Soft timeout: after 20s show help + retry, but keep trying in the background
  // (if it connects at second 25 the guest still joins automatically).
  const [slow, setSlow] = useState(false);
  const joined = !!duo.hello;
  useEffect(() => {
    if (joined) return;
    const t = setTimeout(() => setSlow(true), JOIN_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [joined]);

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
            <Notice p={p}>{duo.error ?? "Couldn't connect to your friend."}</Notice>
            <Actions p={p} onHome={onHome} />
          </>
        ) : joined ? (
          // Connected — only waiting for this phone's camera permission.
          <Status p={p}>Almost there — tap “Allow” so your friend can see you.</Status>
        ) : slow ? (
          <>
            <Status p={p}>Still trying to connect…</Status>
            <Notice p={p}>
              <b>This is taking longer than usual.</b> Make sure your friend still has the booth open — the link stops
              working if they close or refresh it. If it keeps failing, ask them for a new link, or switch to another
              Wi-Fi or mobile data.
            </Notice>
            <Actions p={p} onHome={onHome} />
          </>
        ) : (
          <Status p={p}>Connecting to your friend…</Status>
        )}

        <p className="text-xs" style={{ color: p.sub }}>
          Your browser will ask to use the camera — tap Allow. Video goes straight between your two phones.
        </p>
      </div>
    </div>
  );
}
