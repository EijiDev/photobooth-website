/**
 * /api/pass — "Duo, take turns" (see ./_pass.ts for the flow).
 * All images are end-to-end encrypted in the browser; this only stores bytes.
 *   POST   /api/pass               { config, filterId, intensity, images, writeHash } → { id }
 *   POST   /api/pass?id=X&part=b   { images, secret, device }                        → { ok }
 *   GET    /api/pass?id=X          → { config, filterId, intensity, a, b | null }
 *   DELETE /api/pass?id=X          { secret }                                        → { ok }
 */
import { blobConfigured, blobStorage, isCredentialsError } from "./_blobStorage.js";
import { createPass, deletePass, json, readPass, submitSecond } from "./_pass.js";

const notConfigured = () => json({ error: "not-configured" }, 503);

/** Log the real reason (Vercel → Logs) and tell the browser something useful. */
function failure(e: unknown): Response {
  console.error("[api/pass]", e);
  if (isCredentialsError(e)) return json({ error: "not-configured", detail: "blob-credentials" }, 503);
  return json({ error: "server-error" }, 500);
}

export async function GET(request: Request): Promise<Response> {
  if (!blobConfigured()) return notConfigured();
  const id = new URL(request.url).searchParams.get("id") ?? "";
  try {
    return await readPass(blobStorage, id);
  } catch (e) {
    return failure(e);
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!blobConfigured()) return notConfigured();
  const params = new URL(request.url).searchParams;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "bad-json" }, 400);
  }
  try {
    const id = params.get("id");
    if (id && params.get("part") === "b") return await submitSecond(blobStorage, id, body);
    return await createPass(blobStorage, body);
  } catch (e) {
    return failure(e);
  }
}

export async function DELETE(request: Request): Promise<Response> {
  if (!blobConfigured()) return notConfigured();
  const id = new URL(request.url).searchParams.get("id") ?? "";
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "bad-json" }, 400);
  }
  try {
    return await deletePass(blobStorage, id, body);
  } catch (e) {
    return failure(e);
  }
}
