/**
 * "Duo, take turns" — server logic (storage-agnostic, so it can be tested).
 *
 * Person A takes their half of each photo → POST /api/pass → gets an id.
 * Person B opens the link → GET /api/pass?id= → shoots their halves →
 * POST /api/pass?id=&part=b. Either of them can then GET the finished strip.
 * Everything under pass/<id>/ is deleted after 7 days (daily cron).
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

interface PassConfig {
  frameId: string;
  count: number;
  themeId: string;
}

interface PassMeta {
  v: 1;
  createdAt: string;
  config: PassConfig;
  filterId: string;
  intensity: number;
  images: number;
}

const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

const enc = new TextEncoder();
const dec = new TextDecoder();
const ID_RE = /^[a-z0-9]{10}$/;
const isStr = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

function newId(): string {
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

/** Base64 JPEG → bytes, or null if it isn't a reasonable JPEG. */
function decodeJpeg(b64: unknown): Uint8Array | null {
  if (typeof b64 !== "string" || b64.length > MAX_IMAGE_BYTES * 1.4) return null;
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  const isJpeg = bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return isJpeg && bytes.length <= MAX_IMAGE_BYTES ? bytes : null;
}

function decodeImages(list: unknown, expected?: number): Uint8Array[] | null {
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_IMAGES) return null;
  if (expected !== undefined && list.length !== expected) return null;
  const out = list.map(decodeJpeg);
  return out.every(Boolean) ? (out as Uint8Array[]) : null;
}

const toB64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

async function readMeta(storage: PassStorage, id: string): Promise<PassMeta | null> {
  const raw = await storage.readFile(`pass/${id}/meta.json`);
  if (!raw) return null;
  const meta = JSON.parse(dec.decode(raw)) as PassMeta;
  const ageMs = Date.now() - new Date(meta.createdAt).getTime();
  return ageMs > RETENTION_DAYS * 86_400_000 ? null : meta;
}

/** POST /api/pass — person A uploads their halves. */
export async function createPass(storage: PassStorage, body: unknown): Promise<Response> {
  const b = body as { config?: Partial<PassConfig>; filterId?: unknown; intensity?: unknown; images?: unknown };
  const c = b?.config;
  if (!c || !isStr(c.frameId, 40) || !isStr(c.themeId, 40) || !Number.isInteger(c.count) || c.count! < 1 || c.count! > MAX_IMAGES)
    return json({ error: "bad-config" }, 400);
  const images = decodeImages(b.images);
  if (!images) return json({ error: "bad-images" }, 400);

  const id = newId();
  await Promise.all(images.map((img, i) => storage.putFile(`pass/${id}/a-${i}.jpg`, img, "image/jpeg")));
  const meta: PassMeta = {
    v: 1,
    createdAt: new Date().toISOString(),
    config: { frameId: c.frameId, count: c.count!, themeId: c.themeId },
    filterId: isStr(b.filterId, 40) ? b.filterId : "original",
    intensity: typeof b.intensity === "number" ? Math.min(1, Math.max(0, b.intensity)) : 1,
    images: images.length,
  };
  await storage.putFile(`pass/${id}/meta.json`, enc.encode(JSON.stringify(meta)), "application/json");
  return json({ id, expiresInDays: RETENTION_DAYS });
}

/** POST /api/pass?id=&part=b — person B uploads their halves (again after a retake is fine). */
export async function submitSecond(storage: PassStorage, id: string, body: unknown): Promise<Response> {
  if (!ID_RE.test(id)) return json({ error: "bad-id" }, 400);
  const meta = await readMeta(storage, id);
  if (!meta) return json({ error: "not-found" }, 404);
  const images = decodeImages((body as { images?: unknown })?.images, meta.images);
  if (!images) return json({ error: "bad-images" }, 400);
  await Promise.all(images.map((img, i) => storage.putFile(`pass/${id}/b-${i}.jpg`, img, "image/jpeg")));
  // Marker written last, so readers never see a half-uploaded part B.
  await storage.putFile(`pass/${id}/b.json`, enc.encode(JSON.stringify({ at: new Date().toISOString() })), "application/json");
  return json({ ok: true });
}

/** GET /api/pass?id= — the strip so far (A's halves, plus B's once finished). */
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
  const a = await Promise.all(range.map((i) => read(`a-${i}.jpg`)));
  const done = await storage.readFile(`pass/${id}/b.json`);
  const b = done ? await Promise.all(range.map((i) => read(`b-${i}.jpg`))) : null;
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
