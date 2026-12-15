// GET /api/youtube/ws?channel=@handle  (WebSocket)
// Hands the overlay's socket to the YouTube relay (a Durable Object in the
// jexchat-youtube Worker, one per channel), which polls YouTube's live chat once
// and sends new chat to every overlay watching that channel.
// Only pages served from this same site may use it.

export async function onRequest({ request, env }) {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    return new Response("expected a WebSocket", { status: 426 });
  }
  if (!sameSite(request)) return new Response("forbidden", { status: 403 });
  const channel = normalizeChannel(new URL(request.url).searchParams.get("channel"));
  if (!channel) return new Response("use an @handle, a channel ID or a video ID", { status: 400 });
  if (!env.YOUTUBE_CHAT) return new Response("the YouTube relay isn't set up on this site", { status: 503 });
  if (!allowed(channel, env.YOUTUBE_CHANNELS)) return refuse();

  const stub = env.YOUTUBE_CHAT.get(env.YOUTUBE_CHAT.idFromName(channel));
  return stub.fetch(new Request(`https://youtube-relay/ws?channel=${encodeURIComponent(channel)}`, request));
}

// YOUTUBE_CHANNELS (a Pages environment variable): comma-separated @handles, channel IDs or
// video IDs that may use the relay. Unset or empty = any channel. Every live channel uses part
// of the account's free daily Durable Object allowance, so the owner can keep it to their own.
function allowed(channel, list) {
  const names = String(list || "").split(",").map(normalizeChannel).filter(Boolean);
  return !names.length || names.includes(channel);
}

// Tells the overlay (once, over a socket it can read) that this channel isn't allowed, so it
// stops retrying instead of reconnecting every 30 seconds.
function refuse() {
  const pair = new WebSocketPair();
  pair[1].accept();
  pair[1].send(JSON.stringify({ type: "status", state: "notallowed" }));
  pair[1].close(4003, "channel not allowed");
  return new Response(null, { status: 101, webSocket: pair[0] });
}

// Same rules as workers/youtube/src/youtube.js: handles are case-insensitive, IDs are not.
function normalizeChannel(raw) {
  const v = String(raw || "").trim();
  if (/^@[\w.-]{1,100}$/.test(v)) return v.toLowerCase();
  if (/^UC[\w-]{22}$/.test(v) || /^[\w-]{11}$/.test(v)) return v;
  return null;
}

// Browsers always send Origin when opening a WebSocket; it must be this site's own address.
function sameSite(request) {
  try { return new URL(request.headers.get("origin")).host === new URL(request.url).host; } catch { return false; }
}
