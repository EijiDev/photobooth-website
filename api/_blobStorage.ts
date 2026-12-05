/**
 * Vercel Blob adapter for the take-turns duo. Photos are stored PRIVATE:
 * there's no public URL — only our own /api/pass function can read them.
 *
 * Credentials (set automatically when you connect a Blob store in Vercel → Storage):
 *  - newer stores: BLOB_STORE_ID (+ Vercel's built-in OIDC login, no token needed), or
 *  - older stores / local `vercel dev`: BLOB_READ_WRITE_TOKEN.
 */
import { del, get, list, put } from "@vercel/blob";
import type { PassStorage } from "./_pass.js";

const access = "private" as const;

export const blobConfigured = () => !!(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN);

/** True when the Blob SDK failed because it has no usable credentials. */
export function isCredentialsError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e);
  return /credentials|BLOB_READ_WRITE_TOKEN|BLOB_STORE_ID|oidc|access denied|forbidden|unauthori[sz]ed/i.test(msg);
}

export const blobStorage: PassStorage = {
  async putFile(pathname, body, contentType) {
    await put(pathname, Buffer.from(body), { access, contentType, addRandomSuffix: false, allowOverwrite: true });
  },
  async readFile(pathname) {
    // useCache: false → always the latest version (part B can be re-uploaded after a retake).
    const res = await get(pathname, { access, useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    return new Uint8Array(await new Response(res.stream).arrayBuffer());
  },
  async listPaths(prefix) {
    const out: { pathname: string; uploadedAt: Date }[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({ prefix, cursor, limit: 1000 });
      out.push(...page.blobs.map((b) => ({ pathname: b.pathname, uploadedAt: new Date(b.uploadedAt) })));
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return out;
  },
  async deletePaths(pathnames) {
    if (pathnames.length) await del(pathnames);
  },
};
