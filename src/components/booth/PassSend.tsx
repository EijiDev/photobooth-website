import { useState } from "react";
import { Check, Copy, LoaderCircle, Lock, RotateCcw, Send, UserRound } from "lucide-react";
import type { BoothPalette } from "../../booth/ui";
import { PassError } from "../../pass/client";
import { BRAND } from "../../brand";

interface PassSendProps {
  /** Your half of each photo (data URLs). */
  halves: string[];
  /** Aspect (w/h) of one half, for the preview. */
  halfAspects: number[];
  onRetake: (index: number) => void;
  /** Uploads your halves and returns the link for your friend. */
  onCreate: () => Promise<string>;
  palette: BoothPalette;
}

type State = { kind: "idle" } | { kind: "uploading" } | { kind: "ready"; link: string } | { kind: "error"; message: string };

/** Take-turns duo, person A: review your half, upload, and send the link. */
export default function PassSend({ halves, halfAspects, onRetake, onCreate, palette: p }: PassSendProps) {
  const [state, setState] = useState<State>({ kind: "idle" });
  const [copied, setCopied] = useState(false);

  const create = async () => {
    setState({ kind: "uploading" });
    try {
      setState({ kind: "ready", link: await onCreate() });
    } catch (e) {
      const kind = e instanceof PassError ? e.kind : "network";
      setState({
        kind: "error",
        message:
          kind === "not-configured"
            ? "Take-turns isn't set up on this website yet (storage is missing). The site owner needs to connect Vercel Blob."
            : "Couldn't upload your photos. Check your internet and try again.",
      });
    }
  };

  const copy = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt("Copy this link:", link);
    }
  };

  const share = async (link: string) => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: BRAND.name,
          text: "I saved you a spot in our photo strip! Open this to add your poses next to mine:",
          url: link,
        });
        return;
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") return;
      }
    }
    void copy(link);
  };

  const busy = state.kind === "uploading";

  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col items-center gap-5 px-4 pb-10 pt-6">
      <div className="text-center">
        <h1 className="text-2xl" style={{ fontWeight: 800, color: p.text }}>
          Your part is done!
        </h1>
        <p className="mt-1 text-sm" style={{ color: p.sub }}>
          Send the link — your friend adds their poses next to yours, whenever they're free.
        </p>
      </div>

      {/* Mini strip: your half + your friend's empty spot */}
      <div className="flex w-full max-w-[260px] flex-col gap-2 rounded-2xl border p-2.5" style={{ borderColor: p.border, backgroundColor: p.panel }}>
        {halves.map((src, i) => (
          <div key={i} className="flex gap-1.5">
            <button
              type="button"
              disabled={busy || state.kind === "ready"}
              onClick={() => onRetake(i)}
              className="group relative flex-1 overflow-hidden rounded-lg disabled:cursor-default"
              style={{ aspectRatio: `${halfAspects[i]}` }}
              aria-label={`Retake photo ${i + 1}`}
            >
              <img src={src} alt="" className="h-full w-full object-cover" />
              {state.kind === "idle" || state.kind === "error" ? (
                <span className="absolute inset-0 flex items-center justify-center gap-1 bg-black/0 text-[11px] font-semibold text-white opacity-0 transition-all group-hover:bg-black/40 group-hover:opacity-100">
                  <RotateCcw size={13} /> Retake
                </span>
              ) : null}
            </button>
            <div
              className="flex flex-1 items-center justify-center rounded-lg border-2 border-dashed"
              style={{ borderColor: p.border, color: p.sub }}
            >
              <UserRound size={18} />
            </div>
          </div>
        ))}
        <p className="pt-0.5 text-center text-[11px]" style={{ color: p.sub }}>
          You · your friend's spot
        </p>
      </div>

      {state.kind === "ready" ? (
        <div className="w-full rounded-2xl border p-4" style={{ borderColor: p.border, backgroundColor: p.panel }}>
          <p className="mb-2 text-sm" style={{ fontWeight: 700, color: p.text }}>
            Link ready — send it to your friend
          </p>
          <div
            className="mb-3 truncate rounded-xl border px-3 py-2 text-xs"
            style={{ borderColor: p.border, backgroundColor: p.chip, color: p.sub }}
          >
            {state.link}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => share(state.link)}
              className="flex flex-1 items-center justify-center gap-2 rounded-full bg-red-600 py-3 text-sm text-white transition-colors hover:bg-red-700 active:scale-95"
              style={{ fontWeight: 700 }}
            >
              <Send size={15} /> Send to your friend
            </button>
            <button
              type="button"
              onClick={() => copy(state.link)}
              className="flex items-center justify-center gap-2 rounded-full border px-4 py-3 text-sm active:scale-95"
              style={{ borderColor: p.border, color: p.text, fontWeight: 600 }}
            >
              {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <p className="mt-3 text-xs leading-relaxed" style={{ color: p.sub }}>
            Open the same link later to get your finished strip.
          </p>
          <PrivateNote p={p} />
        </div>
      ) : (
        <>
          {state.kind === "error" && (
            <p className="w-full rounded-2xl border px-4 py-3 text-sm" style={{ borderColor: p.border, backgroundColor: p.panel, color: p.text }}>
              {state.message}
            </p>
          )}
          <button
            type="button"
            onClick={create}
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-red-600 py-3.5 text-sm text-white transition-colors hover:bg-red-700 active:scale-95 disabled:opacity-60"
            style={{ fontWeight: 700 }}
          >
            {busy ? <LoaderCircle size={17} className="animate-spin" /> : <Send size={17} />}
            {busy ? "Saving your photos…" : "Get the link for your friend"}
          </button>
          <p className="text-center text-xs" style={{ color: p.sub }}>
            Not happy with one? Tap it to retake.
          </p>
          <PrivateNote p={p} />
        </>
      )}
    </main>
  );
}

/** Short privacy line: photos are end-to-end encrypted and expire after 7 days. */
function PrivateNote({ p }: { p: BoothPalette }) {
  return (
    <p className="mt-2 flex items-center justify-center gap-1.5 text-xs" style={{ color: p.sub }}>
      <Lock size={12} className="text-red-600 dark:text-red-400" />
      Private &amp; secure · only you and your friend can see these · expires in 7 days
    </p>
  );
}
