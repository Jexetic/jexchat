// Tests the YouTube relay Durable Object (workers/youtube/) with a fake YouTube,
// fake sockets and a fake clock. Run: node tests/youtube-relay.mjs
import { YouTubeChat, MAX_FETCHES } from "../workers/youtube/src/relay.js";
import { normalizeChannel } from "../workers/youtube/src/youtube.js";

const results = [];
const ok = (name, cond, info = "") => results.push({ name, pass: !!cond, info });

// ---------- fakes ----------
class FakeSocket {
  constructor() { this.sent = []; this.att = null; this.open = true; }
  send(t) { if (!this.open) throw new Error("closed"); this.sent.push(t); }
  close() { this.open = false; }
  serializeAttachment(a) { this.att = structuredClone(a); }
  deserializeAttachment() { return this.att; }
  json() { return this.sent.filter((t) => t !== "pong").map((t) => JSON.parse(t)); }
}
globalThis.WebSocketPair = class { constructor() { this[0] = new FakeSocket(); this[1] = new FakeSocket(); } };
const RealResponse = globalThis.Response;
globalThis.Response = class extends RealResponse {
  constructor(body, init = {}) {
    const status = init.status === 101 ? 200 : init.status;
    super(body, { ...init, status });
    this._status = init.status;
    this.webSocket = init.webSocket;
  }
  get status() { return this._status ?? super.status; }
};

function makeRelay(youtube) {
  const sockets = [];
  let alarm = null;
  const ctx = {
    acceptWebSocket: (ws) => sockets.push(ws),
    getWebSockets: () => sockets.filter((s) => s.open),
    setWebSocketAutoResponse() {},
    storage: { getAlarm: async () => alarm, setAlarm: async (t) => { alarm = t; } },
  };
  const relay = new YouTubeChat(ctx, {});
  let clock = 1_000_000;
  relay.now = () => clock;
  relay.sleep = async (ms) => { clock += ms; };
  relay.fetchFn = async (url, init) => { youtube.calls.push(url); return youtube.handle(url, init); };
  return {
    relay, sockets,
    get alarm() { return alarm; },
    advance(ms) { clock += ms; },
    get clock() { return clock; },
    async connect(channel) {
      const res = await relay.fetch(new Request(`https://x/ws?channel=${encodeURIComponent(channel)}`, { headers: { upgrade: "websocket" } }));
      return { res, server: sockets[sockets.length - 1] };
    },
    // Runs the pending alarm if it's due.
    async tick() {
      if (alarm == null || alarm > clock) return false;
      alarm = null;
      await relay.alarm();
      return true;
    },
  };
}

const LIVE_PAGE = `<link rel="canonical" href="https://www.youtube.com/watch?v=abcdefghijk">"isLiveNow":true "videoDetails":{"videoId":"abcdefghijk","channelId":"UCaaaaaaaaaaaaaaaaaaaaaa"}`;
const CHAT_PAGE = `"INNERTUBE_CLIENT_VERSION":"2.20261201.00.00" {"title":"Live chat","selected":false,"continuation":{"reloadContinuationData":{"continuation":"TOKEN0"}}}`;
const chatJson = (token, actions) => JSON.stringify({ continuationContents: { liveChatContinuation: { continuations: [{ invalidationContinuationData: { continuation: token, timeoutMs: 5000 } }], actions } } });
const textAction = (id, t) => ({ addChatItemAction: { item: { liveChatTextMessageRenderer: { id, message: { runs: [{ text: t }] } } } } });

function fakeYouTube({ live = true, notFound = false, chat } = {}) {
  const y = { calls: [], polls: 0, live };
  y.handle = (url, init) => {
    if (url.endsWith("/live")) {
      if (notFound) return new RealResponse("nope", { status: 404 });
      return new RealResponse(y.live ? LIVE_PAGE : `<link rel="canonical" href="https://www.youtube.com/@x">`);
    }
    if (url.includes("/live_chat?")) return new RealResponse(CHAT_PAGE);
    if (url.includes("get_live_chat")) {
      y.lastBody = JSON.parse(init.body);
      return chat ? chat(y, ++y.polls) : new RealResponse(chatJson("T" + ++y.polls, [textAction("m" + y.polls, "msg " + y.polls)]));
    }
    return new RealResponse("?", { status: 500 });
  };
  return y;
}

// ---------- tests ----------
ok("Channel names: handles lowercased, IDs kept, junk refused",
  normalizeChannel("@Jexetic") === "@jexetic" && normalizeChannel("UCaaaaaaaaaaaaaaaaaaaaaa") === "UCaaaaaaaaaaaaaaaaaaaaaa" &&
  normalizeChannel("abcdefghijk") === "abcdefghijk" && normalizeChannel("https://evil/") === null && normalizeChannel("") === null);

{
  const yt = fakeYouTube();
  const t = makeRelay(yt);
  const { res, server } = await t.connect("@Chan");
  ok("Overlay socket is accepted and an alarm starts the relay", res.status === 101 && res.webSocket && t.alarm != null);
  await t.tick();
  const msgs = server.json();
  const status = msgs.find((m) => m.type === "status");
  const actions = msgs.filter((m) => m.type === "actions").flatMap((m) => m.actions);
  ok("Finds the live stream and reports it", status?.state === "live" && status.channelId === "UCaaaaaaaaaaaaaaaaaaaaaa" && status.videoId === "abcdefghijk", JSON.stringify(status));
  ok("Uses the Live chat token and the page's client version", yt.calls[1].includes("live_chat?is_popout=1&v=abcdefghijk") && yt.lastBody.context.client.clientVersion === "2.20261201.00.00");
  ok("Skips the history the first poll returns", !actions.some((a) => a.addChatItemAction.item.liveChatTextMessageRenderer.id === "m1") && actions.length > 0, actions.length);
  ok("One alarm stays inside the free plan's 50 requests", yt.calls.length <= MAX_FETCHES && yt.calls.length >= 20, yt.calls.length);
  ok("Next batch is scheduled right away while live", t.alarm != null && t.alarm <= t.clock);
  ok("Each poll uses the previous poll's token", yt.lastBody.continuation === "T" + (yt.polls - 1));

  // A second overlay shares the same poller and is told the stream is live at once.
  const before = yt.calls.length;
  const second = await t.connect("@Chan");
  ok("A second overlay gets the live status straight away", second.server.json()[0]?.state === "live");
  await t.tick();
  const both = t.sockets.map((s) => s.json().filter((m) => m.type === "actions").length);
  ok("Both overlays get the same chat from one poller", both[0] > 0 && both[1] > 0 && yt.calls.length - before <= MAX_FETCHES, both.join(","));

  // Everyone leaves: the relay stops.
  t.sockets.forEach((s) => s.close());
  t.advance(10);
  const calls = yt.calls.length;
  await t.tick();
  ok("Stops polling when no overlay is connected", yt.calls.length === calls && t.alarm == null, `${yt.calls.length - calls} calls, alarm ${t.alarm}`);
}

{
  const yt = fakeYouTube({ live: false });
  const t = makeRelay(yt);
  const { server } = await t.connect("@sleepy");
  await t.tick();
  ok("Offline channel: says so and checks again in a minute", server.json()[0]?.state === "offline" && t.alarm - t.clock === 60000 && yt.calls.length === 1, `${t.alarm - t.clock}`);
  t.advance(60000);
  await t.tick();
  ok("Offline status isn't repeated", server.json().length === 1 && yt.calls.length === 2);
  yt.live = true;
  t.advance(60000);
  await t.tick();
  ok("Picks the stream up when it goes live", server.json().some((m) => m.state === "live") && server.json().some((m) => m.type === "actions"));
}

{
  const yt = fakeYouTube({ notFound: true });
  const t = makeRelay(yt);
  const { server } = await t.connect("@nobody");
  await t.tick();
  ok("Unknown channel: reports it and waits 10 minutes", server.json()[0]?.state === "notfound" && t.alarm - t.clock === 600000);
}

{
  // Stream ends after 3 polls.
  const yt = fakeYouTube({ chat: (y, n) => new RealResponse(n > 3 ? JSON.stringify({ continuationContents: { liveChatContinuation: { actions: [] } } }) : chatJson("T" + n, [textAction("e" + n, "x")])) });
  const t = makeRelay(yt);
  const { server } = await t.connect("@ender");
  await t.tick();
  ok("Stream end: tells overlays and looks for the next stream in 30s", server.json().some((m) => m.state === "ended") && t.alarm - t.clock === 30000);
}

{
  // YouTube errors: retries, then starts over with a fresh token.
  const yt = fakeYouTube({ chat: () => new RealResponse("busy", { status: 503 }) });
  const t = makeRelay(yt);
  const { server } = await t.connect("@flaky");
  await t.tick();
  const wait = t.alarm - t.clock;
  t.advance(wait);
  await t.tick();
  const starts = yt.calls.filter((u) => u.endsWith("/live")).length;
  ok("Failing polls start over (fresh stream lookup) 5s after 5 tries", wait === 5000 && starts === 2 && yt.calls.length === 14, `${wait}ms, ${starts} starts, ${yt.calls.length} calls`);
  ok("No chat is sent from failed polls", !server.json().some((m) => m.type === "actions"));
}

{
  // Network throws on the stream lookup.
  const yt = fakeYouTube();
  yt.handle = () => { throw new Error("network down"); };
  const t = makeRelay(yt);
  const { server } = await t.connect("@down");
  await t.tick();
  const first = t.alarm - t.clock;
  t.advance(first); await t.tick();
  const second = t.alarm - t.clock;
  ok("Network errors back off", server.json()[0]?.state === "error" && first === 5000 && second === 10000, `${first}, ${second}`);
}

{
  const t = makeRelay(fakeYouTube());
  const bad = await t.relay.fetch(new Request("https://x/ws?channel=%3Cscript%3E", { headers: { upgrade: "websocket" } }));
  const plain = await t.relay.fetch(new Request("https://x/ws?channel=@ok"));
  ok("Bad channel names and plain requests are refused", bad.status === 400 && plain.status === 426 && t.sockets.length === 0);
}

const failed = results.filter((r) => !r.pass);
for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}${r.pass ? "" : "  " + r.info}`);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
