/**
 * Daily cron (see vercel.json): deletes take-turns photos older than 7 days.
 * If CRON_SECRET is set in Vercel, only Vercel's scheduler can call this.
 */
import { blobConfigured, blobStorage } from "./_blobStorage.js";
import { cleanup, json } from "./_pass.js";

export async function GET(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) return json({ error: "unauthorized" }, 401);
  if (!blobConfigured()) return json({ skipped: "blob not configured" });
  try {
    return json(await cleanup(blobStorage));
  } catch {
    return json({ error: "cleanup-failed" }, 500);
  }
}
