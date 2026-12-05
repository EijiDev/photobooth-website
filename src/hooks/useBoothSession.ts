import { useCallback, useEffect, useRef, useState } from "react";
import type { RawShot } from "../booth/types";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export type ShootResult = "complete" | "partial" | "cancelled" | "camera-not-ready";

/**
 * Runs the 3-2-1 countdown → capture → flash sequence for one or more slots.
 * Each shot is stored raw (unfiltered, uncropped), so filters and retakes can
 * be changed later without quality loss.
 */
type Capture = (index: number) => HTMLCanvasElement | null | Promise<HTMLCanvasElement | null>;

export function useBoothSession(
  totalShots: number,
  capture: Capture,
  initial?: (HTMLCanvasElement | RawShot | null)[],
) {
  // `initial`: photos that already exist — a reopened take-turns strip, or a session
  // restored after a refresh (those keep their ids).
  const [shots, setShots] = useState<(RawShot | null)[]>(() =>
    Array.from({ length: totalShots }, (_, i) => {
      const s = initial?.[i];
      if (!s) return null;
      return s instanceof HTMLCanvasElement ? { id: uid(), canvas: s } : s;
    }),
  );
  const [countdown, setCountdown] = useState<number | null>(null);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [flashKey, setFlashKey] = useState(0);

  // Source of truth for the async loop (state updates are async).
  const shotsRef = useRef<(RawShot | null)[]>(shots);
  // Bumping this cancels any running sequence.
  const runId = useRef(0);

  useEffect(() => {
    const ids = runId;
    return () => {
      ids.current++; // cancel on unmount
    };
  }, []);

  const shoot = useCallback(
    async (indices: number[], seconds: number): Promise<ShootResult> => {
      const id = ++runId.current;
      const alive = () => runId.current === id;

      for (const index of indices) {
        setActiveIndex(index);
        for (let s = seconds; s > 0; s--) {
          if (!alive()) return "cancelled";
          setCountdown(s);
          await sleep(1000);
        }
        if (!alive()) return "cancelled";
        setCountdown(null);
        setFlashKey((k) => k + 1); // flash now — duo capture may still be waiting for the friend's photo

        const canvas = await capture(index);
        if (!canvas) {
          setActiveIndex(null);
          return "camera-not-ready";
        }
        const next = [...shotsRef.current];
        next[index] = { id: uid(), canvas };
        shotsRef.current = next;
        setShots(next);
        // Let the flash play (+ a beat to re-pose in countdown mode). Short in instant mode.
        await sleep(seconds === 0 ? 250 : 650);
      }

      if (!alive()) return "cancelled";
      setActiveIndex(null);
      return shotsRef.current.every(Boolean) ? "complete" : "partial";
    },
    [capture],
  );

  const cancel = useCallback(() => {
    runId.current++;
    setCountdown(null);
    setActiveIndex(null);
  }, []);

  const reset = useCallback(() => {
    runId.current++;
    const empty = Array(totalShots).fill(null);
    shotsRef.current = empty;
    setShots(empty);
    setCountdown(null);
    setActiveIndex(null);
  }, [totalShots]);

  /** Duo guest: store a photo the host sent. */
  const put = useCallback((index: number, canvas: HTMLCanvasElement) => {
    const next = [...shotsRef.current];
    next[index] = { id: uid(), canvas };
    shotsRef.current = next;
    setShots(next);
  }, []);

  /** Duo guest: play the flash in sync with the host's snap. */
  const flash = useCallback(() => setFlashKey((k) => k + 1), []);

  /** Duo guest: show the host's countdown. */
  const mirrorCountdown = useCallback((value: number | null, index: number | null) => {
    setCountdown(value);
    setActiveIndex(index);
  }, []);

  return {
    shots,
    countdown,
    activeIndex,
    flashKey,
    running: activeIndex !== null,
    shoot,
    cancel,
    reset,
    put,
    flash,
    mirrorCountdown,
  };
}
