// GET /api/kick/ws  (WebSocket)
// Kick's chat socket only accepts connections from kick.com, so this passes
// the overlay's socket straight through with a kick.com origin (approved by
// the project owner). Frames are not read or changed here; the overlay speaks
// Kick's protocol itself. Only pages served from this same site may use it.

const UPSTREAM = "https://realtime.us-east-1.platform.kick.com/connection/websocket";

export async function onRequest({ request }) {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    return new Response("expected a WebSocket", { status: 426 });
  }
  if (!sameSite(request)) return new Response("forbidden", { status: 403 });
  const headers = new Headers();
  headers.set("upgrade", "websocket");
  headers.set("origin", "https://kick.com");
  headers.set("user-agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36");
  return fetch(UPSTREAM, { headers });
}

// Browsers always send Origin when opening a WebSocket; it must be this site's own address.
function sameSite(request) {
  try { return new URL(request.headers.get("origin")).host === new URL(request.url).host; } catch { return false; }
}
