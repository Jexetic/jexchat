// The relay's Durable Object: one per YouTube channel. It polls the channel's live
// chat once, however many overlays are open, and sends new chat to all of them over
// WebSockets. Overlays reach it through the Pages site's /api/youtube/ws.
//
// Free plan costs (Dec 2026): polling runs in alarm batches of up to MAX_FETCHES YouTube
// requests (subrequests aren't billed), so an hour of live chat costs about 60 alarm
// requests instead of the ~1,800 Function requests the old browser polling used.
// Waiting on YouTube doesn't count as CPU time.
import { findLive, getChat, normalizeChannel } from "./youtube.js";

export const POLL_MS = 2000;      // between chat polls (youtube.com suggests ~5-10s; faster feels live)
export const BATCH_MS = 60000;    // one alarm polls for up to this long...
export const MAX_FETCHES = 40;    // ...or this many YouTube requests (free plan allows 50 per invocation)
const RETRY = { offline: 60000, ended: 30000, nochat: 300000, notfound: 600000 };

export class YouTubeChat {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.s = null;          // where the channel's chat stands (memory only; rebuilt if the object restarts)
    this.running = false;   // an alarm batch is polling right now
    // Overlays ping every 30s; answered without waking the object.
    if (typeof WebSocketRequestResponsePair !== "undefined") {
      ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    }
    // Overridable in tests.
    this.fetchFn = (...a) => fetch(...a);
    this.now = () => Date.now();
    this.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  }

  sockets() {
    return this.ctx.getWebSockets();
  }

  async fetch(request) {
    const channel = normalizeChannel(new URL(request.url).searchParams.get("channel"));
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("expected a WebSocket", { status: 426 });
    if (!channel) return new Response("bad channel", { status: 400 });

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ channel });
    // Tell a newcomer where things stand (live, waiting, not found…).
    if (this.s && this.s.state !== "starting") safeSend(server, statusMessage(this.s));
    if (!this.running && (await this.ctx.storage.getAlarm()) == null) await this.ctx.storage.setAlarm(this.now());
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage() { /* overlays only send pings, answered by the auto-response */ }
  webSocketClose(ws, code, reason) {
    try { ws.close(code === 1005 ? 1000 : code, reason); } catch { /* already closed */ }
  }
  webSocketError(ws) {
    try { ws.close(1011, "error"); } catch { /* already closed */ }
  }

  async alarm() {
    if (this.running) return;
    this.running = true;
    let next = null;
    try {
      next = await this.run();
    } catch (e) {
      console.error("[youtube] batch failed", e?.stack || e);
      next = this.now() + 10000;
    } finally {
      this.running = false;
    }
    // Nobody watching: stop. The next overlay to connect starts it again.
    if (next != null && this.sockets().length) await this.ctx.storage.setAlarm(next);
  }

  // One batch: starts or polls until the batch is used up. Returns when to run next, or null.
  async run() {
    const end = this.now() + BATCH_MS;
    let fetches = 0;
    while (this.sockets().length) {
      const s = this.current();
      if (!s) return null;
      if (s.state !== "live") {
        if (this.now() < s.retryAt) return s.retryAt;
        if (fetches + 2 > MAX_FETCHES) return this.now();
        fetches += 2;
        await this.start(s);
        continue;
      }
      if (fetches >= MAX_FETCHES || this.now() >= end) return this.now();
      fetches++;
      await this.poll(s);
      if (s.state === "live") await this.sleep(POLL_MS);
    }
    return null;
  }

  // The chat state for the channel the overlays asked for.
  current() {
    const channel = this.sockets()[0]?.deserializeAttachment()?.channel;
    if (!channel) return null;
    if (!this.s || this.s.channel !== channel) this.s = { channel, state: "starting", retryAt: 0, errors: 0 };
    return this.s;
  }

  async start(s) {
    let r;
    try { r = await findLive(s.channel, this.fetchFn); }
    catch (e) { r = { state: "error", text: e.message || "couldn't reach YouTube" }; }
    const was = s.state + "|" + (s.text || "");
    if (r.state === "live") {
      Object.assign(s, r, { failures: 0, errors: 0, text: "" });
    } else {
      s.state = r.state;
      s.text = r.text || "";
      s.errors = r.state === "error" ? (s.errors || 0) + 1 : 0;
      s.retryAt = this.now() + (RETRY[r.state] ?? Math.min(60000, 5000 * 2 ** (s.errors - 1)));
    }
    if (s.state + "|" + (s.text || "") !== was || s.state === "live") this.broadcast(statusMessage(s));
  }

  async poll(s) {
    let d;
    try {
      d = await getChat(s.continuation, s.clientVersion, this.fetchFn);
    } catch (e) {
      console.warn("[youtube] poll failed", e.message);
      if (++s.failures >= 5) {
        // Start over (find the stream and a fresh token).
        s.state = "error";
        s.text = e.message;
        s.retryAt = this.now() + 5000;
      } else {
        await this.sleep(5000);
      }
      return;
    }
    s.failures = 0;
    if (d.ended) {
      s.state = "ended";
      s.text = "";
      s.retryAt = this.now() + RETRY.ended;
      this.broadcast(statusMessage(s));
      return;
    }
    s.continuation = d.continuation;
    if (s.skipFirst) s.skipFirst = false; // recent history from before anyone connected
    else if (d.actions.length) this.broadcast(JSON.stringify({ type: "actions", actions: d.actions }));
  }

  broadcast(text) {
    for (const ws of this.sockets()) safeSend(ws, text);
  }
}

function statusMessage(s) {
  return JSON.stringify({ type: "status", state: s.state, text: s.text || "", channelId: s.channelId || null, videoId: s.videoId || null });
}

function safeSend(ws, text) {
  try { ws.send(text); } catch { /* closing */ }
}
