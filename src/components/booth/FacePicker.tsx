import { Ban, LoaderCircle } from "lucide-react";
import { FACE_EFFECTS } from "../../booth/face/effects";
import type { BoothPalette } from "../../booth/ui";

interface FacePickerProps {
  selectedId: string;
  onSelect: (id: string) => void;
  /** The selected effect is still downloading. */
  loading: boolean;
  palette: BoothPalette;
}

const SIZE = 56;

/** "Face fun" props (ears, shades, crowns…) that follow your face. */
export default function FacePicker({ selectedId, onSelect, loading, palette: p }: FacePickerProps) {
  return (
    <div className="no-scrollbar -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 pt-2 md:mx-0 md:grid md:grid-cols-[repeat(auto-fill,minmax(60px,1fr))] md:justify-items-center md:gap-x-2 md:gap-y-3 md:overflow-visible md:px-0">
      {FACE_EFFECTS.map((fx) => {
        const active = fx.id === selectedId;
        return (
          <button
            key={fx.id}
            type="button"
            onClick={() => onSelect(fx.id)}
            className="flex shrink-0 snap-start flex-col items-center gap-1.5 transition-transform active:scale-95"
            aria-pressed={active}
            aria-label={`Face filter: ${fx.name}`}
          >
            <span
              aria-hidden
              className="relative flex items-center justify-center rounded-2xl transition-all duration-300"
              style={{
                width: SIZE,
                height: SIZE,
                backgroundColor: p.chip,
                boxShadow: active ? `0 0 0 3px ${p.panel}, 0 0 0 5px ${p.accent}` : "none",
                transform: active ? "translateY(-2px)" : undefined,
              }}
            >
              {fx.icon ? (
                <img src={fx.icon} alt="" draggable={false} className="h-[74%] w-[74%] object-contain" />
              ) : (
                <Ban size={20} style={{ color: p.sub }} />
              )}
              {active && loading && fx.icon && (
                <span className="absolute inset-0 flex items-center justify-center rounded-2xl bg-black/45 text-white">
                  <LoaderCircle size={20} className="animate-spin" />
                </span>
              )}
            </span>
            <span className="text-[11px]" style={{ color: active ? p.text : p.sub, fontWeight: active ? 700 : 500 }}>
              {fx.name}
            </span>
          </button>
        );
      })}
    </div>
  );
}
