/**
 * "Duo, take turns" — browser side.
 * Person A shoots their half of each photo and uploads it; person B opens the
 * link later, shoots their half next to A's, and uploads theirs.
 *
 * PRIVACY — end-to-end encrypted:
 *  - Every photo is encrypted here, in the browser (AES-256-GCM), before upload.
 *  - The key and a write secret live only in the link's #fragment
 *    (…?finish=ID#k=KEY&w=SECRET). Browsers never send the fragment to servers,
 *    so our server, Vercel and the site owner only ever store encrypted bytes.
 *  - The write secret (only its hash is on the server) is needed to submit or
 *    delete; the first device to finish claims part B.
 *  - Everything is deleted after 7 days, or right away with "Delete from server".
 */
import type { BoothConfig } from "../booth/types";
import { BRAND } from "../brand";
import { coverCrop, createCanvas, ctx2d } from "../booth/render/canvas";
import { decodeFrame, DIVIDER } from "../duo/protocol";

/** What BoothPage needs to run a take-turns session. */
export type PassMode =
  /** Person A: shoots their halves, then uploads and shares the link. */
  | { role: "first"; create: (halves: HTMLCanvasElement[], look: { filterId: string; intensity: number }) => Promise<string> }
  /** Person B: A's halves are shown next to the live camera; B's halves are uploaded when done. */
  | {
      role: "second";
      partner: HTMLCanvasElement[];
      submit: (halves: HTMLCanvasElement[]) => Promise<void>;
      remove: () => Promise<void>;
    }
  /** Finished strip (opened again by either person): decorate and save. */
  | { role: "done"; remove: () => Promise<void> };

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

export type PassErrorKind =
  | "not-found"
  | "not-configured"
  | "network"
  /** Link is missing its #key part (e.g. copied without the end). */
  | "incomplete-link"
  /** Link's key doesn't decrypt these photos. */
  | "bad-key"
  /** Wrong write secret. */
  | "forbidden"
  /** Part B was already finished from another device. */
  | "claimed";

export class PassError extends Error {
  kind: PassErrorKind;
  constructor(kind: PassErrorKind) {
    super(kind);
    this.kind = kind;
  }
}

/** The secrets that travel only in the link #fragment. */
export interface PassSecrets {
  /** AES-GCM key (base64url). */
  key: string;
  /** Write secret (base64url). */
  write: string;
}

export function passLink(id: string, secrets: PassSecrets): string {
  return `${window.location.origin}${window.location.pathname}?finish=${id}#k=${secrets.key}&w=${secrets.write}`;
}

/** Reads #k=…&w=… from the current URL (never sent to any server). */
export function passSecretsFromUrl(): PassSecrets | null {
  const h = new URLSearchParams(window.location.hash.slice(1));
  const key = h.get("k");
  const write = h.get("w");
  return key && write ? { key, write } : null;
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

/* ───────────── encoding helpers ───────────── */

const toB64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const toB64Url = (bytes: Uint8Array) => toB64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64Url = (s: string) => fromB64(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
const randomSecret = (bytes = 24) => toB64Url(crypto.getRandomValues(new Uint8Array(bytes)));

async function sha256(text: string): Promise<string> {
  return toB64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}

/* ───────────── end-to-end encryption (AES-256-GCM) ───────────── */

async function newSecrets(): Promise<PassSecrets> {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", key));
  return { key: toB64Url(raw), write: randomSecret() };
}

function importKey(secrets: PassSecrets): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", fromB64Url(secrets.key), "AES-GCM", false, ["encrypt", "decrypt"]);
}

/** Canvas → JPEG → encrypted (12-byte IV + ciphertext) → base64. */
async function encryptPhoto(canvas: HTMLCanvasElement, key: CryptoKey): Promise<string> {
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode failed"))), "image/jpeg", 0.85),
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, await blob.arrayBuffer()));
  const out = new Uint8Array(iv.length + cipher.length);
  out.set(iv);
  out.set(cipher, iv.length);
  return toB64(out);
}

async function decryptPhoto(b64: string, key: CryptoKey): Promise<HTMLCanvasElement> {
  const bytes = fromB64(b64);
  let jpeg: ArrayBuffer;
  try {
    jpeg = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, key, bytes.slice(12));
  } catch {
    throw new PassError("bad-key");
  }
  return decodeFrame(jpeg);
}

/** A random id for this browser, so only the device that finished part B can retake it. */
function deviceId(passId: string): string {
  const k = `${BRAND.slug}.pass.${passId}.device`;
  try {
    const existing = localStorage.getItem(k);
    if (existing) return existing;
    const fresh = randomSecret();
    localStorage.setItem(k, fresh);
    return fresh;
  } catch {
    return (memoryDevice[passId] ??= randomSecret()); // private browsing: works for this visit
  }
}
const memoryDevice: Record<string, string> = {};

async function call(url: string, init?: RequestInit) {
  let res: Response;
  try {
    res = await fetch(url, { ...init, cache: "no-store" });
  } catch {
    throw new PassError("network");
  }
  if (res.status === 404) throw new PassError("not-found");
  if (res.status === 503) throw new PassError("not-configured");
  if (res.status === 403) throw new PassError("forbidden");
  if (res.status === 409) throw new PassError("claimed");
  if (!res.ok) throw new PassError("network");
  return res.json();
}

const post = (url: string, method: string, body: unknown) =>
  call(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Person A: encrypt + upload halves → returns the full link (with the #key) for the friend. */
export async function createPass(
  config: BoothConfig,
  look: { filterId: string; intensity: number },
  halves: HTMLCanvasElement[],
): Promise<string> {
  const secrets = await newSecrets();
  const key = await importKey(secrets);
  const images = await Promise.all(halves.map((h) => encryptPhoto(h, key)));
  const data = await post("/api/pass", "POST", {
    config: { frameId: config.frameId, count: config.count, themeId: config.themeId },
    ...look,
    images,
    writeHash: await sha256(secrets.write), // the secret itself never leaves the link
  });
  return passLink(data.id as string, secrets);
}

/** Person B: encrypt + upload halves (proves they have the link; claims part B for this device). */
export async function submitSecond(id: string, secrets: PassSecrets, halves: HTMLCanvasElement[]): Promise<void> {
  const key = await importKey(secrets);
  const images = await Promise.all(halves.map((h) => encryptPhoto(h, key)));
  await post(`/api/pass?id=${id}&part=b`, "POST", { images, secret: secrets.write, device: deviceId(id) });
}

/** Either person: wipe the strip from the server now. */
export async function deletePass(id: string, secrets: PassSecrets): Promise<void> {
  await post(`/api/pass?id=${id}`, "DELETE", { secret: secrets.write });
}

/** Download + decrypt (locally, with the key from the link). */
export async function loadPass(id: string, secrets: PassSecrets): Promise<LoadedPass> {
  let key: CryptoKey;
  try {
    key = await importKey(secrets);
  } catch {
    throw new PassError("incomplete-link");
  }
  const data = await call(`/api/pass?id=${id}`);
  const decodeAll = (list: string[]) => Promise.all(list.map((b64) => decryptPhoto(b64, key)));
  return {
    config: data.config,
    filterId: data.filterId,
    intensity: data.intensity,
    expiresAt: data.expiresAt,
    a: await decodeAll(data.a),
    b: data.b ? await decodeAll(data.b) : null,
  };
}
