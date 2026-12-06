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
  /** A link already made for these photos (restored after a refresh). */
  initialLink?: string;
  onLinkCreated?: (link: string) => void;
  palette: BoothPalette;
}

type State = { kind: "idle" } | { kind: "uploading" } | { kind: "ready"; link: string } | { kind: "error"; message: string };

/**
 * Take-turns duo, person A: review your half, upload, and send the link.
 * Phone: title → strip preview → actions. Tablet/desktop: strip on the left, actions on the right.
 */
export default function PassSend({
  halves,
  halfAspects,
  onRetake,
  onCreate,
  initialLink,
  onLinkCreated,
  palette: p,
}: PassSendProps) {
  const [state, setState] = useState<State>(() => (initialLink ? { kind: "ready", link: initialLink } : { kind: "idle" }));
  const [copied, setCopied] = useState(false);

  const create = async () => {
    setState({ kind: "uploading" });
    try {
      const link = await onCreate();
      setState({ kind: "ready", link });
      onLinkCreated?.(link);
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
  const canRetake = state.kind === "idle" || state.kind === "error";
  // Strip aspect (w/h): each row is two halves side by side, so its height is width / (2 × half aspect).
  const stripAspect = 1 / halfAspects.reduce((sum, a) => sum + 1 / (2 * a), 0);

  return (
    <main
      className="mx-auto grid w-full min-w-0 max-w-5xl flex-1 grid-cols-[minmax(0,1fr)] content-start gap-5 px-4 pb-10 pt-5 [--strip-h:40dvh] sm:px-6 md:grid-cols-[minmax(0,1fr)_minmax(0,420px)] md:content-center md:gap-x-12 md:gap-y-5 md:pt-8 md:[--strip-h:68dvh] md:[grid-template-areas:'strip_intro''strip_card']"
    >
      {/* Title */}
      <header className="text-center md:self-end md:text-left md:[grid-area:intro]">
        <h1 className="text-2xl sm:text-3xl" style={{ fontWeight: 800, color: p.text }}>
          Your part is done!
        </h1>
        <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed md:mx-0" style={{ color: p.sub }}>
          Send the link — your friend adds their poses next to yours, whenever they're free.
        </p>
      </header>

      {/* Mini strip: your half + your friend's empty spot. Sized to fit the screen height. */}
      <div className="flex justify-center md:[grid-area:strip]">
        <div
          className="flex flex-col gap-1.5 rounded-2xl border p-2 shadow-sm"
          style={{
            borderColor: p.border,
            backgroundColor: p.panel,
            width: `min(100%, 340px, calc(var(--strip-h) * ${stripAspect.toFixed(4)} + 16px))`,
          }}
        >
          {halves.map((src, i) => (
            <div key={i} className="flex gap-1.5">
              <button
                type="button"
                disabled={!canRetake}
                onClick={() => onRetake(i)}
                className="group relative min-w-0 flex-1 overflow-hidden rounded-lg disabled:cursor-default"
                style={{ aspectRatio: `${halfAspects[i]}` }}
                aria-label={`Retake photo ${i + 1}`}
              >
                <img src={src} alt="" className="h-full w-full object-cover" />
                {canRetake && (
                  <span className="absolute inset-0 flex items-center justify-center gap-1 text-[11px] font-semibold text-white opacity-0 transition-all group-hover:bg-black/40 group-hover:opacity-100">
                    <RotateCcw size={13} /> Retake
                  </span>
                )}
              </button>
              <div
                className="flex min-w-0 flex-1 items-center justify-center rounded-lg border-2 border-dashed"
                style={{ borderColor: p.border, color: p.sub, aspectRatio: `${halfAspects[i]}` }}
              >
                <UserRound size={18} />
              </div>
            </div>
          ))}
          <p className="pt-0.5 text-center text-[11px]" style={{ color: p.sub }}>
            You · your friend's spot
          </p>
        </div>
      </div>

      {/* Actions */}
      <section className="w-full min-w-0 md:self-start md:[grid-area:card]">
        {state.kind === "ready" ? (
          <div className="rounded-2xl border p-4 sm:p-5" style={{ borderColor: p.border, backgroundColor: p.panel }}>
            <p className="mb-2 flex items-center gap-1.5 text-sm" style={{ fontWeight: 700, color: p.text }}>
              <Check size={16} className="text-emerald-600" /> Link ready — send it to your friend
            </p>
            <div
              className="mb-3 min-w-0 truncate rounded-xl border px-3 py-2 text-xs"
              style={{ borderColor: p.border, backgroundColor: p.chip, color: p.sub }}
            >
              {state.link}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => share(state.link)}
                className="flex min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-red-600 py-3 text-sm text-white transition-colors hover:bg-red-700 active:scale-95"
                style={{ fontWeight: 700 }}
              >
                <Send size={15} /> <span className="truncate">Send to your friend</span>
              </button>
              <button
                type="button"
                onClick={() => copy(state.link)}
                className="flex shrink-0 items-center justify-center gap-2 rounded-full border px-4 py-3 text-sm active:scale-95"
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
          <div className="rounded-2xl border p-4 sm:p-5" style={{ borderColor: p.border, backgroundColor: p.panel }}>
            <ol className="mb-4 space-y-2 text-sm" style={{ color: p.text }}>
              {["Get the link", "Send it to your friend", "Open it again later for your finished strip"].map((step, i) => (
                <li key={step} className="flex items-center gap-2.5">
                  <span
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] text-white"
                    style={{ backgroundColor: p.accent, fontWeight: 700 }}
                  >
                    {i + 1}
                  </span>
                  {step}
                </li>
              ))}
            </ol>
            {state.kind === "error" && (
              <p className="mb-3 rounded-xl border px-3 py-2.5 text-sm" style={{ borderColor: p.border, color: p.text }}>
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
            <p className="mt-2.5 text-center text-xs" style={{ color: p.sub }}>
              Not happy with one? Tap it to retake.
            </p>
            <PrivateNote p={p} />
          </div>
        )}
      </section>
    </main>
  );
}

/** Short privacy line: photos are end-to-end encrypted and expire after 7 days. */
function PrivateNote({ p }: { p: BoothPalette }) {
  return (
    <p className="mt-2 flex items-center justify-center gap-1.5 text-center text-xs" style={{ color: p.sub }}>
      <Lock size={12} className="shrink-0 text-red-600 dark:text-red-400" />
      Private &amp; secure · only you and your friend can see these · expires in 7 days
    </p>
  );
}
