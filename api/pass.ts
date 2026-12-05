/**
 * /api/pass — "Duo, take turns" (see ./_pass.ts for the flow).
 *   POST /api/pass               { config, filterId, intensity, images: base64 JPEG[] } → { id }
 *   POST /api/pass?id=X&part=b   { images: base64 JPEG[] }                              → { ok }
 *   GET  /api/pass?id=X          → { config, filterId, intensity, a: base64[], b: base64[] | null }
 */
import { blobConfigured, blobStorage } from "./_blobStorage.js";
import { createPass, json, readPass, submitSecond } from "./_pass.js";

const notConfigured = () => json({ error: "not-configured" }, 503);

export async function GET(request: Request): Promise<Response> {
  if (!blobConfigured()) return notConfigured();
  const id = new URL(request.url).searchParams.get("id") ?? "";
  try {
    return await readPass(blobStorage, id);
  } catch {
    return json({ error: "server-error" }, 500);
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
  } catch {
    return json({ error: "server-error" }, 500);
  }
}
