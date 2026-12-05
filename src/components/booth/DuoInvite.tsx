import { useState } from "react";
import { Check, Copy, LoaderCircle, Send, UserRound } from "lucide-react";
import type { DuoSession } from "../../duo/useDuoSession";
import type { BoothPalette } from "../../booth/ui";
import { BRAND } from "../../brand";

/** Host's invite card: share the link, see when the friend joins. */
export default function DuoInvite({ duo, palette: p }: { duo: DuoSession; palette: BoothPalette }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(duo.link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt("Copy this link:", duo.link);
    }
  };

  const share = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: BRAND.name,
          text: "Let's take photobooth pics together! Open this to join me live:",
          url: duo.link,
        });
        return;
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") return;
      }
    }
    void copy();
  };

  if (duo.status === "error") {
    return (
      <div className="w-full max-w-md rounded-2xl border p-4 text-center text-sm" style={{ borderColor: p.border, backgroundColor: p.panel, color: p.text }}>
        {duo.error}
      </div>
    );
  }

  const ready = duo.status !== "starting";

  return (
    <div className="w-full max-w-md rounded-2xl border p-4" style={{ borderColor: p.border, backgroundColor: p.panel }}>
      <div className="mb-3 flex items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-red-50 text-red-600 dark:bg-red-950 dark:text-red-400">
          {ready ? <UserRound size={18} /> : <LoaderCircle size={18} className="animate-spin" />}
        </span>
        <div className="min-w-0">
          <p className="text-sm" style={{ color: p.text, fontWeight: 700 }}>
            {ready ? "Invite your friend" : "Creating your private room…"}
          </p>
          <p className="text-xs leading-snug" style={{ color: p.sub }}>
            Send this link. When they open it, you'll see each other here live.
          </p>
        </div>
      </div>

      <div
        className="mb-3 truncate rounded-xl border px-3 py-2 text-xs tabular-nums"
        style={{ borderColor: p.border, backgroundColor: p.chip, color: p.sub }}
      >
        {ready ? duo.link : "…"}
      </div>

      <div className="flex gap-2">
        <button
          type="button"
          disabled={!ready}
          onClick={share}
          className="flex flex-1 items-center justify-center gap-2 rounded-full bg-red-600 py-2.5 text-sm text-white transition-colors hover:bg-red-700 active:scale-95 disabled:opacity-50"
          style={{ fontWeight: 700 }}
        >
          <Send size={15} /> Send invite
        </button>
        <button
          type="button"
          disabled={!ready}
          onClick={copy}
          className="flex items-center justify-center gap-2 rounded-full border px-4 py-2.5 text-sm transition-colors active:scale-95 disabled:opacity-50"
          style={{ borderColor: p.border, color: p.text, fontWeight: 600 }}
        >
          {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}
