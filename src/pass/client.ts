/**
 * "Duo, take turns" — browser side.
 * Person A shoots their half of each photo and uploads it; person B opens the
 * link later, shoots their half next to A's, and uploads theirs. Photos are
 * stored privately by our /api/pass function and deleted after 7 days.
 */
import type { BoothConfig } from "../booth/types";
import { coverCrop, createCanvas, ctx2d } from "../booth/render/canvas";
import { decodeFrame, DIVIDER } from "../duo/protocol";

/** What BoothPage needs to run a take-turns session. */
export type PassMode =
  /** Person A: shoots their halves, then uploads and shares the link. */
  | { role: "first"; create: (halves: HTMLCanvasElement[], look: { filterId: string; intensity: number }) => Promise<string> }
  /** Person B: A's halves are shown next to the live camera; B's halves are uploaded when done. */
  | { role: "second"; partner: HTMLCanvasElement[]; submit: (halves: HTMLCanvasElement[]) => Promise<void> }
  /** Finished strip (opened again by either person): decorate and save. */
  | { role: "done" };

export interface LoadedPass {
  config: BoothConfig;
  filterId: string;
  intensity: number;
  expiresAt: string;
  /** Person A's halves, one per photo slot. */
  a: HTMLCanvasElement[];
  /** Person B's halves once they've finished, else null. */
  b: HTMLCanvasElement[] | null;
}

export type PassErrorKind = "not-found" | "not-configured" | "network";

export class PassError extends Error {
  kind: PassErrorKind;
  constructor(kind: PassErrorKind) {
    super(kind);
    this.kind = kind;
  }
}

export function passLink(id: string): string {
  return `${window.location.origin}${window.location.pathname}?finish=${id}`;
}

export function passIdFromUrl(): string | null {
  const id = new URLSearchParams(window.location.search).get("finish");
  return id && /^[a-z0-9]{10}$/.test(id) ? id : null;
}

/** Width/height of one person's half of a slot (matches combineSideBySide). */
export function halfAspect(slotAspect: number): number {
  return (slotAspect * (1 - DIVIDER)) / 2;
}

/** Crops a full camera frame to "your half" of a slot. */
export function cropHalf(frame: HTMLCanvasElement, slotAspect: number, maxWidth = 900): HTMLCanvasElement {
  const aspect = halfAspect(slotAspect);
  const crop = coverCrop(frame.width, frame.height, aspect);
  const w = Math.round(Math.min(crop.sw, maxWidth));
  const c = createCanvas(w, Math.round(w / aspect));
  ctx2d(c, true).drawImage(frame, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, c.width, c.height);
  return c;
}

async function toBase64Jpeg(canvas: HTMLCanvasElement): Promise<string> {
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode failed"))), "image/jpeg", 0.85),
  );
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;

async function call(url: string, init?: RequestInit) {
  let res: Response;
  try {
    res = await fetch(url, { ...init, cache: "no-store" });
  } catch {
    throw new PassError("network");
  }
  if (res.status === 404) throw new PassError("not-found");
  if (res.status === 503) throw new PassError("not-configured");
  if (!res.ok) throw new PassError("network");
  return res.json();
}

/** Person A: upload halves → returns the pass id. */
export async function createPass(
  config: BoothConfig,
  look: { filterId: string; intensity: number },
  halves: HTMLCanvasElement[],
): Promise<string> {
  const images = await Promise.all(halves.map(toBase64Jpeg));
  const data = await call("/api/pass", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      config: { frameId: config.frameId, count: config.count, themeId: config.themeId },
      ...look,
      images,
    }),
  });
  return data.id as string;
}

/** Person B: upload halves. */
export async function submitSecond(id: string, halves: HTMLCanvasElement[]): Promise<void> {
  const images = await Promise.all(halves.map(toBase64Jpeg));
  await call(`/api/pass?id=${id}&part=b`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ images }),
  });
}

export async function loadPass(id: string): Promise<LoadedPass> {
  const data = await call(`/api/pass?id=${id}`);
  const decodeAll = (list: string[]) => Promise.all(list.map((b64) => decodeFrame(fromBase64(b64))));
  return {
    config: data.config,
    filterId: data.filterId,
    intensity: data.intensity,
    expiresAt: data.expiresAt,
    a: await decodeAll(data.a),
    b: data.b ? await decodeAll(data.b) : null,
  };
}
