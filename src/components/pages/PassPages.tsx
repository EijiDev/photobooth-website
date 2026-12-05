import { useEffect, useMemo, useState } from "react";
import { Camera, LoaderCircle, Lock, UserRound } from "lucide-react";
import type { BoothConfig } from "../../booth/types";
import type { RestoredSession } from "../../booth/persist";
import RestoreSession from "./RestoreSession";
import { getFrame, normalizeCount } from "../../booth/config/frames";
import { boothPalette } from "../../booth/ui";
import { combineSideBySide } from "../../duo/protocol";
import {
  createPass,
  deletePass,
  halfAspect,
  loadPass,
  PassError,
  passSecretsFromUrl,
  submitSecond,
  type LoadedPass,
} from "../../pass/client";
import Logo from "../layout/Logo";
import BoothPage from "./BoothPage";

interface CommonProps {
  dark: boolean;
  onToggleDark: () => void;
  onHome: () => void;
}

/** Person A: the normal booth; after shooting, their halves are uploaded and a link is made. */
export function PassFirstBooth({
  config,
  onBack,
  ...rest
}: CommonProps & { config: BoothConfig; onBack: () => void; persistKey?: string; restored?: RestoredSession | null }) {
  return (
    <BoothPage
      {...rest}
      config={config}
      onBack={onBack}
      pass={{
        role: "first",
        create: (halves, look) => createPass(config, look, halves),
      }}
    />
  );
}

type Load = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; data: LoadedPass };

const errorText = (e: unknown) => {
  const kind = e instanceof PassError ? e.kind : "network";
  if (kind === "incomplete-link" || kind === "bad-key")
    return "This link is incomplete — the end part (with the secret key) is missing or changed. Ask your friend to copy and send the whole link again.";
  if (kind === "not-found") return "This strip has expired or doesn't exist anymore. Links work for 7 days — ask your friend to start a new one.";
  if (kind === "not-configured") return "Take-turns isn't set up on this website yet.";
  return "Couldn't load the strip. Check your internet connection and try again.";
};

/** Opened from a take-turns link (?finish=ID): finish the strip, or open the finished one. */
export function FinishPage({ id, dark, onToggleDark, onHome }: CommonProps & { id: string }) {
  const p = boothPalette(dark);
  // The decryption key + write secret are in the link #fragment (never sent to the server).
  const [secrets] = useState(passSecretsFromUrl);
  const [load, setLoad] = useState<Load>(() =>
    secrets ? { kind: "loading" } : { kind: "error", message: errorText(new PassError("incomplete-link")) },
  );
  // "Start my photos" is remembered (this tab), so a refresh mid-shoot goes straight back to the booth.
  const startedKey = `pose-and-repeat.finish-started.${id}`;
  const [started, setStartedState] = useState(() => {
    try {
      return sessionStorage.getItem(startedKey) === "1";
    } catch {
      return false;
    }
  });
  const setStarted = (v: boolean) => {
    setStartedState(v);
    try {
      sessionStorage.setItem(startedKey, v ? "1" : "0");
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    if (!secrets) return;
    let alive = true;
    loadPass(id, secrets)
      .then((data) => alive && setLoad({ kind: "ready", data }))
      .catch((e) => alive && setLoad({ kind: "error", message: errorText(e) }));
    return () => {
      alive = false;
    };
  }, [id, secrets]);

  const data = load.kind === "ready" ? load.data : null;
  const layout = useMemo(() => {
    if (!data) return null;
    const frame = getFrame(data.config.frameId);
    return frame.build(normalizeCount(frame, data.config.count));
  }, [data]);

  // Finished strip: rebuild each photo from both halves.
  const finished = useMemo(() => {
    if (!data?.b || !layout) return null;
    return layout.slots.map((slot, i) => combineSideBySide(data.a[i], data.b![i], slot.w / slot.h));
  }, [data, layout]);

  const previews = useMemo(() => data?.a.map((c) => c.toDataURL("image/jpeg", 0.8)) ?? [], [data]);

  const common = { dark, onToggleDark, onBack: onHome, onHome };

  if (data && finished) {
    return (
      <BoothPage
        {...common}
        config={data.config}
        pass={{ role: "done", remove: () => deletePass(id, secrets!) }}
        initialShots={finished}
        initialLook={{ filterId: data.filterId, intensity: data.intensity }}
      />
    );
  }

  if (data && started) {
    // Person B's photos are saved on this device too, so a refresh mid-way doesn't lose them.
    const key = `finish:${id}`;
    return (
      <RestoreSession storageKey={key}>
        {(restored) => (
      <BoothPage
        {...common}
        config={data.config}
        persistKey={key}
        restored={restored}
        pass={{
          role: "second",
          partner: data.a,
          submit: (halves) => submitSecond(id, secrets!, halves),
          remove: () => deletePass(id, secrets!),
        }}
        initialLook={{ filterId: data.filterId, intensity: data.intensity }}
      />
        )}
      </RestoreSession>
    );
  }

  return (
    <div
      className="flex min-h-[100dvh] flex-col items-center justify-center gap-7 px-6 py-10 text-center"
      style={{ fontFamily: "'Outfit', sans-serif", backgroundColor: p.bg, color: p.text }}
    >
      <button type="button" onClick={onHome}>
        <Logo size={32} dark={dark} />
      </button>

      {load.kind === "loading" && (
        <p className="flex items-center gap-2 text-sm" style={{ color: p.sub, fontWeight: 600 }}>
          <LoaderCircle size={16} className="animate-spin text-red-600" /> Opening your strip…
        </p>
      )}

      {load.kind === "error" && (
        <div className="flex max-w-sm flex-col items-center gap-4">
          <p className="rounded-2xl border px-4 py-3 text-sm leading-relaxed" style={{ borderColor: p.border, backgroundColor: p.panel }}>
            {load.message}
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
            <button type="button" onClick={onHome} className="rounded-full border px-6 py-3 text-sm" style={{ borderColor: p.border, fontWeight: 600 }}>
              Go to homepage
            </button>
          </div>
        </div>
      )}

      {data && layout && (
        <div className="flex max-w-sm flex-col items-center gap-5">
          <div>
            <h1 className="text-3xl leading-tight" style={{ fontWeight: 800 }}>
              Your friend saved you a spot
            </h1>
            <p className="mt-2 text-sm leading-relaxed" style={{ color: p.sub }}>
              They already took their photos. Strike your poses right next to theirs to finish the strip — you'll see
              each of their photos beside your camera.
            </p>
          </div>

          {/* Their halves + your empty spots */}
          <div className="flex w-full max-w-[220px] flex-col gap-1.5 rounded-2xl border p-2" style={{ borderColor: p.border, backgroundColor: p.panel }}>
            {previews.map((src, i) => (
              <div key={i} className="flex gap-1.5">
                <img
                  src={src}
                  alt=""
                  className="min-w-0 flex-1 rounded-md object-cover"
                  style={{ aspectRatio: `${halfAspect(layout.slots[i].w / layout.slots[i].h)}` }}
                />
                <div className="flex flex-1 items-center justify-center rounded-md border-2 border-dashed" style={{ borderColor: p.border, color: p.sub }}>
                  <UserRound size={16} />
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setStarted(true)}
            className="flex items-center gap-2 rounded-full bg-red-600 px-8 py-3.5 text-sm text-white shadow-sm transition-colors hover:bg-red-700 active:scale-95"
            style={{ fontWeight: 700 }}
          >
            <Camera size={17} /> Start my photos
          </button>
          <p
            className="flex items-start gap-2 rounded-2xl border px-3.5 py-3 text-left text-xs leading-relaxed"
            style={{ borderColor: p.border, backgroundColor: p.panel, color: p.sub }}
          >
            <Lock size={14} className="mt-0.5 shrink-0 text-red-600" />
            <span>
              <b style={{ color: p.text }}>Private &amp; secure.</b> Only you and your friend can see these photos. They're
              deleted after 7 days.
            </span>
          </p>
          <p className="text-xs" style={{ color: p.sub }}>
            Your browser will ask to use the camera — tap Allow. Available until{" "}
            {new Date(data.expiresAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}.
          </p>
        </div>
      )}
    </div>
  );
}
