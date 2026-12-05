/**
 * LONG-DISTANCE DUO — shared types + image helpers.
 *
 * How a duo session works:
 *  - The HOST opens the booth in duo mode and gets an invite link (?join=CODE).
 *  - The GUEST opens the link; both phones connect directly (WebRTC via PeerJS).
 *    Live video goes phone ↔ phone; the free PeerJS server only introduces them.
 *  - The host runs the countdown. At "snap" both phones capture their own
 *    full-quality frame; the guest sends theirs to the host, the host joins them
 *    side by side (host left, guest right) and sends the result back, so both
 *    strips are identical. After shooting, each person decorates their own copy.
 */
import type { BoothConfig } from "../booth/types";
import { coverCrop, createCanvas, ctx2d } from "../booth/render/canvas";

export type Phase = "shoot" | "edit";

export type DuoMessage =
  /** host → guest, right after connecting */
  | {
      type: "hello";
      config: BoothConfig;
      filterId: string;
      intensity: number;
      phase: Phase;
      retakeIndex: number | null;
    }
  /** either way: should my video be mirrored in your preview (front camera)? */
  | { type: "mirror"; mirror: boolean }
  /** either way: live filter changes while shooting */
  | { type: "filter"; filterId: string; intensity: number }
  /** host → guest: countdown state to display */
  | { type: "countdown"; value: number | null; index: number | null }
  /** host → guest: capture your frame now */
  | { type: "snap"; id: number; index: number }
  /** guest → host: your captured frame (JPEG) */
  | { type: "frame"; id: number; data: ArrayBuffer }
  /** host → guest: the finished side-by-side photo for a slot (JPEG) */
  | { type: "shot"; index: number; data: ArrayBuffer }
  /** host → guest: follow my screen */
  | { type: "phase"; phase: Phase; retakeIndex: number | null }
  /** guest → host: guest tapped the shutter */
  | { type: "shutter" }
  /** guest → host: please retake this photo */
  | { type: "retake"; index: number }
  /** host → guest: started over, clear the photos */
  | { type: "reset" }
  /** local only: the other person connected / left */
  | { type: "__connected" }
  | { type: "__closed" };

/** Peer IDs on the public PeerJS server are global, so ours get a prefix. */
export const PEER_PREFIX = "poserepeat-";

/** Short, easy-to-read room code (no 0/o/1/l/i). */
export function makeRoomCode(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

const ROOM_KEY = "pose-and-repeat.duo-room";

/** The host's room code, kept across a refresh so the friend's link keeps working. */
export function rememberedRoomCode(): string {
  try {
    const saved = sessionStorage.getItem(ROOM_KEY);
    if (saved && /^[a-z0-9]{6}$/.test(saved)) return saved;
    const fresh = makeRoomCode();
    sessionStorage.setItem(ROOM_KEY, fresh);
    return fresh;
  } catch {
    return makeRoomCode();
  }
}

/** Forget the room (leaving the booth / starting a new one). */
export function forgetRoomCode() {
  try {
    sessionStorage.removeItem(ROOM_KEY);
  } catch {
    /* ignore */
  }
}

export function inviteLink(code: string): string {
  return `${window.location.origin}${window.location.pathname}?join=${code}`;
}

/** Reads ?join=CODE from the current URL. */
export function joinCodeFromUrl(): string | null {
  const code = new URLSearchParams(window.location.search).get("join");
  return code && /^[a-z0-9]{4,12}$/.test(code) ? code : null;
}

export function clearJoinFromUrl() {
  if (window.location.search) window.history.replaceState(null, "", window.location.pathname);
}

/* ───────────── frames over the wire ───────────── */

/** Compresses a capture to JPEG bytes for sending (keeps it small but sharp). */
export async function encodeFrame(canvas: HTMLCanvasElement, maxWidth = 1600, quality = 0.85): Promise<ArrayBuffer> {
  let src = canvas;
  if (canvas.width > maxWidth) {
    src = createCanvas(maxWidth, (canvas.height * maxWidth) / canvas.width);
    ctx2d(src).drawImage(canvas, 0, 0, src.width, src.height);
  }
  const blob = await new Promise<Blob>((resolve, reject) =>
    src.toBlob((b) => (b ? resolve(b) : reject(new Error("encode failed"))), "image/jpeg", quality),
  );
  return blob.arrayBuffer();
}

/** Turns received JPEG bytes back into a canvas. */
export async function decodeFrame(data: ArrayBuffer | ArrayBufferView): Promise<HTMLCanvasElement> {
  const bytes = data instanceof ArrayBuffer ? data : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  const url = URL.createObjectURL(new Blob([bytes as ArrayBuffer], { type: "image/jpeg" }));
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("decode failed"));
      el.src = url;
    });
    const c = createCanvas(img.naturalWidth, img.naturalHeight);
    ctx2d(c, true).drawImage(img, 0, 0); // CPU-backed: kept as a photo, must not be wiped
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Emergency fallback: grab the friend's frame from the live video if their photo didn't arrive. */
export function grabVideoFrame(video: HTMLVideoElement, mirror: boolean): HTMLCanvasElement | null {
  if (!video.videoWidth) return null;
  const c = createCanvas(video.videoWidth, video.videoHeight);
  const ctx = ctx2d(c, true);
  if (mirror) {
    ctx.translate(c.width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(video, 0, 0);
  return c;
}

/** Width of the white line between the two halves, as a fraction of the photo width. */
export const DIVIDER = 0.0025;

/**
 * Joins two captures side by side at the slot's aspect ratio (host left,
 * guest right). The result goes through the normal filter/frame pipeline.
 */
export function combineSideBySide(left: HTMLCanvasElement, right: HTMLCanvasElement, aspect: number): HTMLCanvasElement {
  const W = 1600;
  const H = Math.round(W / aspect);
  const c = createCanvas(W, H);
  const ctx = ctx2d(c, true);
  ctx.imageSmoothingQuality = "high";
  const line = Math.max(2, Math.round(W * DIVIDER));
  const half = (W - line) / 2;
  const draw = (img: HTMLCanvasElement, x: number) => {
    const crop = coverCrop(img.width, img.height, half / H);
    ctx.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, x, 0, half, H);
  };
  draw(left, 0);
  draw(right, half + line);
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.fillRect(half, 0, line, H);
  return c;
}
