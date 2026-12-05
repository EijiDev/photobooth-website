/**
 * "Duo, take turns" — server logic (storage-agnostic, so it can be tested).
 *
 * PRIVACY: photos are END-TO-END ENCRYPTED in the browser (AES-GCM). The key is
 * in the link's #fragment, which browsers never send to servers — so this
 * server, Vercel, and the site owner only ever see encrypted bytes.
 *
 * Flow:
 *  - Person A uploads their encrypted halves + a hash of a write secret
 *    → POST /api/pass → { id }.
 *  - Person B opens the link → GET /api/pass?id= (encrypted) → decrypts locally,
 *    shoots, and uploads their encrypted halves → POST /api/pass?id=&part=b,
 *    proving they have the write secret. The first device to finish claims
 *    part B; later re-uploads (retakes) must come from that same device.
 *  - Either person can DELETE /api/pass?id= (with the write secret) at any time.
 *  - Everything under pass/<id>/ is deleted after 7 days (daily cron).
 *
 * Files starting with "_" in /api are not deployed as endpoints by Vercel.
 */

export interface PassStorage {
  putFile(pathname: string, body: Uint8Array, contentType: string): Promise<void>;
  readFile(pathname: string): Promise<Uint8Array | null>;
  listPaths(prefix: string): Promise<{ pathname: string; uploadedAt: Date }[]>;
  deletePaths(pathnames: string[]): Promise<void>;
}

export const RETENTION_DAYS = 7;
const MAX_IMAGES = 6;
const MAX_IMAGE_BYTES = 1_500_000;
/** Encrypted image = 12-byte IV + ciphertext + 16-byte tag; anything smaller is bogus. */
const MIN_IMAGE_BYTES = 200;

interface PassConfig {
  frameId: string;
  count: number;
  themeId: string;
}

interface PassMeta {
  v: 2;
  createdAt: string;
  config: PassConfig;
  filterId: string;
  intensity: number;
  images: number;
  /** SHA-256 of the write secret (the secret itself is only in the link #fragment). */
  writeHash: string;
}

const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

const enc = new TextEncoder();
const dec = new TextDecoder();
const ID_RE = /^[a-z0-9]{10}$/;
const SECRET_RE = /^[A-Za-z0-9_-]{20,100}$/;
const HASH_RE = /^[A-Za-z0-9_-]{43}$/;
const isStr = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

function newId(): string {
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

const b64url = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** base64url(SHA-256(text)) — same as the browser computes. */
export async function sha256(text: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text))));
}

/** Compare without leaking how many characters matched. */
function sameHash(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Base64 encrypted image → bytes (we can't and don't look inside). */
function decodeImage(b64: unknown): Uint8Array | null {
  if (typeof b64 !== "string" || b64.length > MAX_IMAGE_BYTES * 1.4) return null;
  try {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    return bytes.length >= MIN_IMAGE_BYTES && bytes.length <= MAX_IMAGE_BYTES ? bytes : null;
  } catch {
    return null;
  }
}

function decodeImages(list: unknown, expected?: number): Uint8Array[] | null {
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_IMAGES) return null;
  if (expected !== undefined && list.length !== expected) return null;
  const out = list.map(decodeImage);
  return out.every(Boolean) ? (out as Uint8Array[]) : null;
}

const toB64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

async function readJson<T>(storage: PassStorage, path: string): Promise<T | null> {
  const raw = await storage.readFile(path);
  return raw ? (JSON.parse(dec.decode(raw)) as T) : null;
}

async function readMeta(storage: PassStorage, id: string): Promise<PassMeta | null> {
  const meta = await readJson<PassMeta>(storage, `pass/${id}/meta.json`);
  if (!meta || meta.v !== 2) return null;
  const ageMs = Date.now() - new Date(meta.createdAt).getTime();
  return ageMs > RETENTION_DAYS * 86_400_000 ? null : meta;
}

/** Checks the write secret from the link against the stored hash. */
async function authorized(meta: PassMeta, secret: unknown): Promise<boolean> {
  return typeof secret === "string" && SECRET_RE.test(secret) && sameHash(await sha256(secret), meta.writeHash);
}

/** POST /api/pass — person A uploads their encrypted halves. */
export async function createPass(storage: PassStorage, body: unknown): Promise<Response> {
  const b = body as {
    config?: Partial<PassConfig>;
    filterId?: unknown;
    intensity?: unknown;
    images?: unknown;
    writeHash?: unknown;
  };
  const c = b?.config;
  if (!c || !isStr(c.frameId, 40) || !isStr(c.themeId, 40) || !Number.isInteger(c.count) || c.count! < 1 || c.count! > MAX_IMAGES)
    return json({ error: "bad-config" }, 400);
  if (typeof b.writeHash !== "string" || !HASH_RE.test(b.writeHash)) return json({ error: "bad-secret" }, 400);
  const images = decodeImages(b.images);
  if (!images) return json({ error: "bad-images" }, 400);

  const id = newId();
  await Promise.all(images.map((img, i) => storage.putFile(`pass/${id}/a-${i}.bin`, img, "application/octet-stream")));
  const meta: PassMeta = {
    v: 2,
    createdAt: new Date().toISOString(),
    config: { frameId: c.frameId, count: c.count!, themeId: c.themeId },
    filterId: isStr(b.filterId, 40) ? b.filterId : "original",
    intensity: typeof b.intensity === "number" ? Math.min(1, Math.max(0, b.intensity)) : 1,
    images: images.length,
    writeHash: b.writeHash,
  };
  await storage.putFile(`pass/${id}/meta.json`, enc.encode(JSON.stringify(meta)), "application/json");
  return json({ id, expiresInDays: RETENTION_DAYS });
}

/** POST /api/pass?id=&part=b — person B uploads their encrypted halves. */
export async function submitSecond(storage: PassStorage, id: string, body: unknown): Promise<Response> {
  if (!ID_RE.test(id)) return json({ error: "bad-id" }, 400);
  const meta = await readMeta(storage, id);
  if (!meta) return json({ error: "not-found" }, 404);
  const b = body as { images?: unknown; secret?: unknown; device?: unknown };
  if (!(await authorized(meta, b?.secret))) return json({ error: "forbidden" }, 403);
  if (typeof b.device !== "string" || !SECRET_RE.test(b.device)) return json({ error: "bad-device" }, 400);

  // The first device to finish claims part B; only it can re-upload (retakes).
  const deviceHash = await sha256(b.device);
  const claim = await readJson<{ deviceHash: string }>(storage, `pass/${id}/b-claim.json`);
  if (claim && !sameHash(claim.deviceHash, deviceHash)) return json({ error: "claimed" }, 409);

  const images = decodeImages(b.images, meta.images);
  if (!images) return json({ error: "bad-images" }, 400);
  if (!claim) await storage.putFile(`pass/${id}/b-claim.json`, enc.encode(JSON.stringify({ deviceHash })), "application/json");
  await Promise.all(images.map((img, i) => storage.putFile(`pass/${id}/b-${i}.bin`, img, "application/octet-stream")));
  // Marker written last, so readers never see a half-uploaded part B.
  await storage.putFile(`pass/${id}/b.json`, enc.encode(JSON.stringify({ at: new Date().toISOString() })), "application/json");
  return json({ ok: true });
}

/** GET /api/pass?id= — encrypted halves (useless without the key in the link). */
export async function readPass(storage: PassStorage, id: string): Promise<Response> {
  if (!ID_RE.test(id)) return json({ error: "bad-id" }, 400);
  const meta = await readMeta(storage, id);
  if (!meta) return json({ error: "not-found" }, 404);
  const range = Array.from({ length: meta.images }, (_, i) => i);
  const read = async (name: string) => {
    const bytes = await storage.readFile(`pass/${id}/${name}`);
    if (!bytes) throw new Error(`missing ${name}`);
    return toB64(bytes);
  };
  const a = await Promise.all(range.map((i) => read(`a-${i}.bin`)));
  const done = await storage.readFile(`pass/${id}/b.json`);
  const b = done ? await Promise.all(range.map((i) => read(`b-${i}.bin`))) : null;
  return json({
    config: meta.config,
    filterId: meta.filterId,
    intensity: meta.intensity,
    createdAt: meta.createdAt,
    expiresAt: new Date(new Date(meta.createdAt).getTime() + RETENTION_DAYS * 86_400_000).toISOString(),
    a,
    b,
  });
}

/** DELETE /api/pass?id= { secret } — wipe this strip from the server right now. */
export async function deletePass(storage: PassStorage, id: string, body: unknown): Promise<Response> {
  if (!ID_RE.test(id)) return json({ error: "bad-id" }, 400);
  const meta = await readMeta(storage, id);
  if (!meta) return json({ ok: true }); // already gone
  if (!(await authorized(meta, (body as { secret?: unknown })?.secret))) return json({ error: "forbidden" }, 403);
  const files = await storage.listPaths(`pass/${id}/`);
  await storage.deletePaths(files.map((f) => f.pathname));
  return json({ ok: true });
}

/** Daily cron: delete every pass older than RETENTION_DAYS. */
export async function cleanup(storage: PassStorage, now = Date.now()): Promise<{ deletedPasses: number; deletedFiles: number }> {
  const files = await storage.listPaths("pass/");
  const byId = new Map<string, { pathname: string; uploadedAt: Date }[]>();
  for (const f of files) {
    const id = f.pathname.split("/")[1];
    if (!id) continue;
    byId.set(id, [...(byId.get(id) ?? []), f]);
  }
  const cutoff = now - RETENTION_DAYS * 86_400_000;
  const expired = [...byId.values()].filter((group) =>
    // A pass expires when its oldest file (the first upload) is past the cutoff.
    Math.min(...group.map((f) => f.uploadedAt.getTime())) < cutoff,
  );
  const paths = expired.flat().map((f) => f.pathname);
  for (let i = 0; i < paths.length; i += 500) await storage.deletePaths(paths.slice(i, i + 500));
  return { deletedPasses: expired.length, deletedFiles: paths.length };
}
