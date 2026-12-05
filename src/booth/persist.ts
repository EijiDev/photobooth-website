/**
 * Keeps a booth session alive across page refreshes.
 *
 * Everything is stored ON THIS DEVICE ONLY (IndexedDB in the browser) —
 * nothing is uploaded. Photos are saved as JPEG blobs. A session is cleared
 * when you leave the booth, and ignored after 24 hours.
 */
import type { Design, PlacedSticker, RawShot } from "./types";
import { decodeFrame } from "../duo/protocol";

const DB = "pose-and-repeat";
const STORE = "sessions";
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

interface StoredShot {
  id: string;
  blob: Blob;
}

interface StoredSession {
  v: 1;
  savedAt: number;
  design: Design;
  stickers: PlacedSticker[];
  phase: "shoot" | "edit";
  retakeIndex: number | null;
  shots: (StoredShot | null)[];
  /** Take turns, person B: their own raw captures (needed to upload their half). */
  ownShots?: (Blob | null)[];
  /** Take turns, person A: the link already made for these exact photos. */
  link?: { key: string; url: string };
}

/** What BoothPage gets back after a refresh. */
export interface RestoredSession {
  design: Design;
  stickers: PlacedSticker[];
  phase: "shoot" | "edit";
  retakeIndex: number | null;
  shots: (RawShot | null)[];
  ownShots: (HTMLCanvasElement | null)[];
  link?: { key: string; url: string };
}

export type SessionSnapshot = Omit<RestoredSession, "ownShots"> & { ownShots?: (HTMLCanvasElement | null)[] };

let dbPromise: Promise<IDBDatabase> | null = null;
function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = run(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const toJpeg = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode failed"))), "image/jpeg", 0.92),
  );

const fromJpeg = async (blob: Blob) => decodeFrame(await blob.arrayBuffer());

/** Encoded photos are cached per canvas so re-saving (e.g. moving a sticker) is cheap. Weak = no memory leak. */
const blobCache = new WeakMap<HTMLCanvasElement, Blob>();
async function cachedJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  let b = blobCache.get(canvas);
  if (!b) {
    b = await toJpeg(canvas);
    blobCache.set(canvas, b);
  }
  return b;
}

export async function saveSession(key: string, s: SessionSnapshot): Promise<void> {
  try {
    const record: StoredSession = {
      v: 1,
      savedAt: Date.now(),
      design: s.design,
      stickers: s.stickers,
      phase: s.phase,
      retakeIndex: s.retakeIndex,
      shots: await Promise.all(s.shots.map(async (shot) => (shot ? { id: shot.id, blob: await cachedJpeg(shot.canvas) } : null))),
      ownShots: s.ownShots ? await Promise.all(s.ownShots.map((c) => (c ? cachedJpeg(c) : null))) : undefined,
      link: s.link,
    };
    await tx("readwrite", (st) => st.put(record, key));
  } catch {
    /* storage full / private mode — the session just won't survive a refresh */
  }
}

export async function loadSession(key: string): Promise<RestoredSession | null> {
  try {
    const r = await tx<StoredSession | undefined>("readonly", (st) => st.get(key));
    if (!r || r.v !== 1) return null;
    if (Date.now() - r.savedAt > MAX_AGE_MS) {
      void clearSession(key);
      return null;
    }
    return {
      design: r.design,
      stickers: r.stickers,
      phase: r.phase,
      retakeIndex: r.retakeIndex,
      shots: await Promise.all(r.shots.map(async (s) => (s ? { id: s.id, canvas: await fromJpeg(s.blob) } : null))),
      ownShots: r.ownShots ? await Promise.all(r.ownShots.map((b) => (b ? fromJpeg(b) : null))) : [],
      link: r.link,
    };
  } catch {
    return null;
  }
}

export async function clearSession(key: string): Promise<void> {
  try {
    await tx("readwrite", (st) => st.delete(key));
  } catch {
    /* nothing to clear */
  }
}

/* ───────────── which page you were on (per browser tab) ───────────── */

const PAGE_KEY = "pose-and-repeat.page";

export function savePageState<T>(state: T | null) {
  try {
    if (state === null) sessionStorage.removeItem(PAGE_KEY);
    else sessionStorage.setItem(PAGE_KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
}

export function loadPageState<T>(): T | null {
  try {
    const raw = sessionStorage.getItem(PAGE_KEY);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
