import { Fragment, type ReactNode } from "react";
import { Camera, LoaderCircle } from "lucide-react";
import type { ResolvedLook, Slot } from "../../booth/types";
import { needsMask, shapePath } from "../../booth/render/shapes";
import { DIVIDER } from "../../duo/protocol";
import { useElementSize } from "../../hooks/useElementSize";
import LookLayers from "./LookLayers";
import StreamVideo from "./StreamVideo";

/** One live camera shown in the viewfinder. Two sources = long-distance duo (side by side). */
export interface ViewfinderSource {
  stream: MediaStream | null;
  /** A still photo instead of a live camera (take-turns duo: the friend's saved pose). */
  image?: string;
  mirror: boolean;
  /** Receives the <video> used for captures. */
  onElement?: (el: HTMLVideoElement | null) => void;
  /** Small name chip (duo only). */
  tag?: string;
  /** Shown in this half while its stream is missing. */
  placeholder?: ReactNode;
  /** Drawn over this camera (face filter props). */
  overlay?: ReactNode;
}

interface ViewfinderProps {
  sources: ViewfinderSource[];
  /** Your own camera is still starting. */
  loading: boolean;
  error: string | null;
  look: ResolvedLook;
  /** The slot being shot — the viewfinder takes its aspect ratio and shape. */
  slot: Slot;
  countdown: number | null;
  label: string;
  dateText: string;
  /** CSS length limiting the height (e.g. "var(--preview-max)"). */
  maxHeight: string;
  /** Extra chip in the top-right corner (duo connection quality). */
  badge?: ReactNode;
}

const videoClass = "absolute inset-0 h-full w-full object-cover";
const mirrored = (m: boolean) => (m ? { transform: "scaleX(-1)" } : undefined);

/**
 * Live camera(s) with the filter applied in real time, cropped exactly like the
 * final slot. In duo mode the two cameras sit side by side, matching the photo.
 */
export default function Viewfinder({
  sources,
  loading,
  error,
  look,
  slot,
  countdown,
  label,
  dateText,
  maxHeight,
  badge,
}: ViewfinderProps) {
  const [ref, size] = useElementSize<HTMLDivElement>();
  const aspect = slot.w / slot.h;
  const split = sources.length > 1;
  const anyStream = sources.some((s) => s.stream || s.image);

  return (
    <div
      ref={ref}
      className="relative mx-auto overflow-hidden rounded-[28px] bg-neutral-900 shadow-md transition-all duration-500"
      style={{ aspectRatio: `${aspect}`, width: `min(100%, calc(${maxHeight} * ${aspect}))` }}
    >
      {anyStream && (
        <LookLayers
          look={look}
          width={size.width}
          dateText={dateText}
          animateGrain
          skipBlur={split}
          renderSource={(style, key) =>
            split ? (
              // The filter/blend style goes on the row so both halves share one look.
              <div key={key} className="absolute inset-0 flex" style={style}>
                {sources.map((s, i) => (
                  <Fragment key={i}>
                    {i > 0 && <div className="h-full shrink-0 bg-white/90" style={{ width: `${DIVIDER * 100}%` }} />}
                    <div className="relative h-full flex-1 overflow-hidden bg-neutral-800">
                      {s.stream ? (
                        <StreamVideo
                          stream={s.stream}
                          onElement={key === "base" ? s.onElement : undefined}
                          className={videoClass}
                          style={mirrored(s.mirror)}
                        />
                      ) : s.image ? (
                        <img src={s.image} alt="" draggable={false} className={videoClass} />
                      ) : null}
                    </div>
                  </Fragment>
                ))}
              </div>
            ) : (
              <StreamVideo
                key={key}
                stream={sources[0].stream}
                onElement={key === "base" ? sources[0].onElement : undefined}
                className={videoClass}
                style={{ ...style, ...mirrored(sources[0].mirror) }}
              />
            )
          }
        />
      )}

      {/* Face filter props (single camera) */}
      {!split && sources[0].stream && sources[0].overlay}

      {/* Duo: name chips + "waiting for friend" placeholders per half */}
      {split && (
        <div className="pointer-events-none absolute inset-0 flex">
          {sources.map((s, i) => (
            <div key={i} className="relative flex flex-1 items-center justify-center overflow-hidden">
              {s.stream && s.overlay}
              {!s.stream && !s.image && s.placeholder}
              {s.tag && (
                <span className="absolute bottom-2.5 rounded-full bg-black/45 px-2.5 py-0.5 text-[11px] font-semibold text-white backdrop-blur">
                  {s.tag}
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Dim everything outside heart / arch cut-outs */}
      {needsMask(slot) && (
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full"
          viewBox={`0 0 ${slot.w} ${slot.h}`}
          preserveAspectRatio="none"
        >
          <path
            d={`M0 0H${slot.w}V${slot.h}H0Z ${shapePath(slot)}`}
            fill="rgba(20,10,15,0.55)"
            fillRule="evenodd"
          />
          <path
            d={shapePath(slot)}
            fill="none"
            stroke="white"
            strokeOpacity={0.8}
            strokeWidth={slot.w * 0.008}
            strokeDasharray={`${slot.w * 0.03} ${slot.w * 0.02}`}
          />
        </svg>
      )}

      <span className="absolute left-3 top-3 rounded-full bg-black/40 px-3 py-1 text-xs font-semibold text-white backdrop-blur">
        {label}
      </span>
      {badge && <div className="absolute right-3 top-3">{badge}</div>}

      {loading && !error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/80">
          <LoaderCircle className="animate-spin" size={28} />
          <span className="text-sm">Starting camera…</span>
        </div>
      )}

      {error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-neutral-900/90 p-6 text-center text-white">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10">
            <Camera size={22} />
          </div>
          <p className="max-w-xs text-sm leading-relaxed">{error}</p>
        </div>
      )}

      {countdown !== null && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/20">
          <span
            key={countdown}
            className="animate-pop font-black text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.35)]"
            style={{ fontSize: "min(32vw, 160px)" }}
          >
            {countdown}
          </span>
        </div>
      )}
    </div>
  );
}
