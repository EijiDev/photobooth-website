/**
 * Vercel Blob adapter for the take-turns duo. Photos are stored PRIVATE:
 * there's no public URL — only our own /api/pass function can read them.
 *
 * Needs BLOB_READ_WRITE_TOKEN (added automatically when you connect a Blob
 * store to the project in Vercel → Storage).
 */
import { del, get, list, put } from "@vercel/blob";
import type { PassStorage } from "./_pass.js";

const access = "private" as const;

export const blobConfigured = () => !!process.env.BLOB_READ_WRITE_TOKEN;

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
