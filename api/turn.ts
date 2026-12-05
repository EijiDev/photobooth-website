/**
 * GET /api/turn  →  { iceServers: RTCIceServer[], configured: boolean }
 *
 * Vercel serverless function for Long-distance duo. When two devices can't
 * connect directly (common on home routers that isolate devices), video is
 * relayed through a TURN server. This mints short-lived Cloudflare TURN
 * credentials, so the secret API token never reaches the browser.
 *
 * Set in Vercel → Project → Settings → Environment Variables:
 *   CLOUDFLARE_TURN_KEY_ID      (the TURN key's ID)
 *   CLOUDFLARE_TURN_API_TOKEN   (the TURN key's API token)
 */

const headers = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

type IceServer = { urls: string | string[]; username?: string; credential?: string };

/** Browsers hang on port-53 TURN URLs, so drop them (Cloudflare's own recommendation). */
function dropPort53(servers: IceServer[]): IceServer[] {
  return servers
    .map((s) => {
      const urls = (Array.isArray(s.urls) ? s.urls : [s.urls]).filter((u) => !/:53(\?|$)/.test(u));
      return { ...s, urls };
    })
    .filter((s) => s.urls.length > 0);
}

export async function GET(): Promise<Response> {
  const keyId = process.env.CLOUDFLARE_TURN_KEY_ID;
  const token = process.env.CLOUDFLARE_TURN_API_TOKEN;
  if (!keyId || !token) return json({ iceServers: [], configured: false });

  try {
    const res = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ttl: 6 * 60 * 60 }), // credentials valid for 6 hours
      },
    );
    if (!res.ok) return json({ iceServers: [], configured: true, error: `Cloudflare responded ${res.status}` }, 502);
    const data = (await res.json()) as { iceServers?: IceServer | IceServer[] };
    const list = Array.isArray(data.iceServers) ? data.iceServers : data.iceServers ? [data.iceServers] : [];
    return json({ iceServers: dropPort53(list), configured: true });
  } catch {
    return json({ iceServers: [], configured: true, error: "Couldn't reach Cloudflare" }, 502);
  }
}
