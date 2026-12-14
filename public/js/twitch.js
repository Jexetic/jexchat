// Twitch chat through anonymous, read-only IRC over WebSocket.
import { config } from "./config.js";
import { addMessage, addSystem, removeById, removeByUser, clearPlatform, setStatus } from "./render.js";
import { stv } from "./seventv.js";
import { enqueue } from "./pipeline.js";
import { loadTwitchBadges, twitchBadges } from "./twitch-badges.js";
import { third, loadThirdPartyChannel } from "./thirdparty.js";

const roles = (t) => {
  const b = t.badges || "";
  return { sub: /(^|,)(subscriber|founder)\//.test(b), vip: /(^|,)vip\//.test(b), mod: /(^|,)moderator\//.test(b) };
};
const allBadges = (t) => [...twitchBadges(t.badges), ...third.badges(t["user-id"])];

const unescapeTag = (v) =>
  v.replace(/\\(.)/g, (_, c) => ({ s: " ", ":": ";", "\\": "\\", r: "\r", n: "\n" })[c] ?? c);

export function parseIrc(line) {
  const out = { tags: {}, prefix: "", command: "", params: [] };
  let i = 0;
  if (line[0] === "@") {
    const sp = line.indexOf(" ");
    for (const kv of line.slice(1, sp).split(";")) {
      const eq = kv.indexOf("=");
      out.tags[eq < 0 ? kv : kv.slice(0, eq)] = eq < 0 ? "" : unescapeTag(kv.slice(eq + 1));
    }
    i = sp + 1;
  }
  if (line[i] === ":") {
    const sp = line.indexOf(" ", i);
    out.prefix = line.slice(i + 1, sp);
    i = sp + 1;
  }
  const rest = line.slice(i);
  const t = rest.indexOf(" :");
  const head = t >= 0 ? rest.slice(0, t) : rest;
  const parts = head.split(" ").filter(Boolean);
  out.command = parts.shift() || "";
  out.params = parts;
  if (t >= 0) out.params.push(rest.slice(t + 2));
  return out;
}

// Splits text into text and Twitch emote fragments.
// Twitch emote positions count Unicode code points, not UTF-16 units.
// GIFs from Twitch's built-in GIF picker (Tier 2/3 subs) arrive in a "gifs"
// tag: "start-end|giphyId|url", comma separated. The text in that range is the
// GIF's title in brackets, e.g. "[Trump Wow GIF by The Daily Show]".
// Twitch's built-in cheermotes ("Cheer100", "Kappa500" …) in messages that
// carry bits. Their images live at a fixed address; a channel's own custom
// cheermotes would need the Twitch API, so they stay as text (as does any
// prefix whose image fails to load).
const CHEER_PREFIXES = new Set([
  "cheer", "doodlecheer", "biblethump", "cheerwhal", "corgo", "uni", "showlove", "party", "seemsgood",
  "pride", "kappa", "frankerz", "heyguys", "dansgame", "elegiggle", "trihard", "kreygasm", "4head",
  "swiftrage", "notlikethis", "failfish", "vohiyo", "pjsalt", "mrdestructoid", "bday", "ripcheer", "shamrock",
]);
const CHEER_TIERS = [ // lowest bits for each tier, and its colour
  [10000, "#f43021"], [5000, "#0099fe"], [1000, "#1db2a5"], [100, "#9c3ee8"], [1, "#979797"],
];
export function cheerFragments(frags) {
  const out = [];
  for (const f of frags) {
    if (f.type !== "text") { out.push(f); continue; }
    for (const word of f.text.split(/(\s+)/)) {
      const m = /^([a-z0-9]+?)(\d+)$/i.exec(word);
      const bits = m ? +m[2] : 0;
      if (!m || bits < 1 || !CHEER_PREFIXES.has(m[1].toLowerCase())) {
        if (word) {
          const last = out[out.length - 1];
          if (last && last.type === "text") last.text += word; else out.push({ type: "text", text: word });
        }
        continue;
      }
      const [tier, color] = CHEER_TIERS.find(([min]) => bits >= min);
      const base = `https://d3aqoihi2n8ty8.cloudfront.net/actions/${m[1].toLowerCase()}/dark/animated/${tier}`;
      out.push({ type: "cheer", name: word, bits, color, src: `${base}/1.gif`, srcset: `${base}/1.gif 1x, ${base}/2.gif 2x, ${base}/4.gif 4x` });
    }
  }
  return out;
}

export function twitchFragments(text, emotesTag, gifsTag) {
  const chars = Array.from(text);
  const ranges = [];
  if (config.gifs && gifsTag) {
    for (const g of gifsTag.split(/,(?=\d+-\d+\|)/)) {
      const m = /^(\d+)-(\d+)\|([^|]*)\|(.+)$/.exec(g);
      if (m && +m[2] >= +m[1] && +m[2] < chars.length && /^https:\/\//.test(m[4])) ranges.push({ s: +m[1], e: +m[2], gif: { id: m[3], url: m[4] } });
    }
  }
  for (const group of (emotesTag || "").split("/")) {
    const [id, pos] = group.split(":");
    if (!pos) continue;
    for (const r of pos.split(",")) {
      const [s, e] = r.split("-").map(Number);
      // Bad positions (not numbers, backwards, past the end) would duplicate or lose text.
      if (Number.isInteger(s) && Number.isInteger(e) && s >= 0 && e >= s && e < chars.length) ranges.push({ s, e, id });
    }
  }
  ranges.sort((a, b) => a.s - b.s);
  const out = [];
  let cur = 0;
  for (const r of ranges) {
    if (r.s < cur) continue;
    if (r.s > cur) out.push({ type: "text", text: chars.slice(cur, r.s).join("") });
    if (r.gif) {
      const title = chars.slice(r.s, r.e + 1).join("").replace(/^\[|\]$/g, "");
      out.push({ type: "gif", src: r.gif.url, name: title, id: r.gif.id });
      cur = r.e + 1;
      continue;
    }
    const base = `https://static-cdn.jtvnw.net/emoticons/v2/${r.id}/default/dark`;
    out.push({
      type: "emote",
      provider: "twitch",
      name: chars.slice(r.s, r.e + 1).join(""),
      src: `${base}/1.0`,
      srcset: `${base}/1.0 1x, ${base}/2.0 2x, ${base}/3.0 4x`,
    });
    cur = r.e + 1;
  }
  if (cur < chars.length) out.push({ type: "text", text: chars.slice(cur).join("") });
  return out;
}

let roomId = null;

function handlePrivmsg(m) {
  const t = m.tags;
  if (t["source-room-id"] && roomId && t["source-room-id"] !== roomId && !config.sharedChat) return;

  let text = m.params[1] || "";
  let action = false;
  const am = /^\u0001ACTION (.*?)\u0001?$/s.exec(text); // some clients leave off the closing \u0001
  if (am) { text = am[1]; action = true; }

  const login = m.prefix.split("!")[0];
  const userKey = t["user-id"] ? "twitch:" + t["user-id"] : "";
  let reply = null;
  if (t["reply-parent-display-name"]) {
    reply = { user: t["reply-parent-display-name"], text: t["reply-parent-msg-body"] || "" };
  }

  let highlight = null;
  let note = null;
  if (t.bits) { highlight = "bits"; note = `Cheered ${t.bits} bits`; }
  else if (t["msg-id"] === "highlighted-message") { highlight = "highlighted"; note = "Highlighted message"; }
  // Channel point rewards that ask for text: highlighted only (the reward name needs a login to look up).
  else if (t["custom-reward-id"] && config.redeems) highlight = "redeem";
  else if (t["first-msg"] === "1") { highlight = "first"; note = "First time chatting"; }

  let native = twitchFragments(text, t.emotes, t.gifs);
  if (t.bits) native = cheerFragments(native);
  if (reply) {
    // Twitch puts "@name " at the start of replies; the reply line already shows it.
    // Stripped after the emotes are placed, because their positions count it.
    const prefix = ("@" + (t["reply-parent-user-login"] || t["reply-parent-display-name"]) + " ").toLowerCase();
    const first = native[0];
    if (first && first.type === "text" && first.text.toLowerCase().startsWith(prefix)) {
      first.text = first.text.slice(prefix.length);
      if (!first.text) native.shift();
    }
  }
  enqueue(userKey, () =>
    addMessage({
      platform: "twitch",
      id: t.id,
      userKey,
      login,
      user: t["display-name"] || login,
      color: t.color,
      badges: allBadges(t),
      roles: roles(t),
      fragments: native,
      action,
      highlight,
      note,
      reply,
    })
  );
}

const massGifts = new Set(); // community gift ids of multi-gifts already shown

function handleUsernotice(m) {
  const t = m.tags;
  let kind = t["msg-id"] || "notice";
  // Shared chat: subs, raids, announcements etc. from a partner channel are
  // left out; only this channel's events are shown (partner chat still is).
  if (t["source-room-id"] && t["source-room-id"] !== t["room-id"]) return;
  if (kind === "sharedchatnotice") {
    if (!t["source-room-id"]) return; // can't tell whose it is
    kind = t["source-msg-id"] || kind;
  }
  const userKey = t["user-id"] ? "twitch:" + t["user-id"] : "";
  const login = t.login || "";
  const text = m.params[1] || "";
  const sys = t["system-msg"] || "";

  // A multi-gift ("X is gifting 5 subs") is followed by one "gifted a sub to Y"
  // per recipient, all carrying the same community gift id. Show the one
  // summary line and drop the per-recipient lines. A single gift on its own
  // (or one whose summary we never saw) is still shown.
  const giftId = t["msg-param-community-gift-id"] || t["msg-param-origin-id"] || "";
  if (kind === "submysterygift" && giftId) {
    if ((+t["msg-param-mass-gift-count"] || 0) <= 1) return; // the single "gifted to Y" line says more
    massGifts.add(giftId);
    if (massGifts.size > 50) massGifts.delete(massGifts.values().next().value);
  }
  if ((kind === "subgift" || kind === "anonsubgift") && giftId && massGifts.has(giftId)) return;

  if (kind === "announcement") {
    enqueue(userKey, () =>
      addMessage({
        platform: "twitch",
        id: t.id,
        userKey,
        login,
        user: t["display-name"] || login,
        color: t.color,
        badges: allBadges(t),
        roles: roles(t),
        fragments: twitchFragments(text, t.emotes),
        highlight: "announcement",
        accent: ({ BLUE: "blue", GREEN: "green", ORANGE: "orange", PURPLE: "purple" })[t["msg-param-color"]] || "",
        note: "Announcement",
      })
    );
    return;
  }

  enqueue(userKey, () =>
    addSystem({
      platform: "twitch",
      kind,
      id: t.id,
      userKey,
      text: sys || `${t["display-name"] || login} ${kind}`,
      user: t["display-name"] || login,
      color: t.color,
      badges: allBadges(t),
      roles: roles(t),
      fragments: text ? twitchFragments(text, t.emotes) : [],
    })
  );
}

export function connectTwitch(channel) {
  loadTwitchBadges(channel);
  let attempt = 0;

  const open = () => {
    setStatus("Twitch", "connecting…");
    const ws = new WebSocket("wss://irc-ws.chat.twitch.tv:443");
    let pingTimer = null;
    let joinTimer = null;
    let lastData = Date.now();
    let closed = false;
    // One way out, however the socket ends (close, error, or going silent).
    const reconnect = () => {
      if (closed) return;
      closed = true;
      clearTimeout(openTimer);
      clearInterval(pingTimer);
      clearTimeout(joinTimer);
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
      try { ws.close(); } catch { /* already closed */ }
      const wait = Math.min(30000, 1000 * 2 ** attempt++);
      setStatus("Twitch", `disconnected, retrying in ${Math.round(wait / 1000)}s`);
      setTimeout(open, wait);
    };

    // A socket that never opens (stuck connecting) is given up on too.
    const openTimer = setTimeout(() => ws.readyState !== 1 && reconnect(), 15000);
    ws.onopen = () => {
      clearTimeout(openTimer);
      // Twitch says nothing when a channel doesn't exist, so warn if the join isn't confirmed.
      joinTimer = setTimeout(() => setStatus("Twitch", `#${channel} didn't respond. Check the channel name.`, true), 15000);
      ws.send("CAP REQ :twitch.tv/tags twitch.tv/commands");
      ws.send("PASS SCHMOOPIIE");
      ws.send("NICK justinfan" + Math.floor(10000 + Math.random() * 80000));
      ws.send("JOIN #" + channel);
      // Our own ping every minute; Twitch answers with a PONG. A socket that has said nothing
      // for 2.5 minutes is dead (it can stay "open" after a network drop), so start a new one.
      pingTimer = setInterval(() => {
        if (Date.now() - lastData > 150000) return reconnect();
        if (ws.readyState === 1) ws.send("PING :keepalive");
      }, 30000);
    };
    ws.onmessage = (ev) => {
      lastData = Date.now();
      for (const line of String(ev.data).split("\r\n")) {
        if (!line) continue;
        try { handleLine(line); } catch (e) { console.warn("[twitch] bad line", line, e); }
      }
    };
    const handleLine = (line) => {
      const m = parseIrc(line);
      switch (m.command) {
        case "PING": ws.send("PONG :" + (m.params[0] || "tmi.twitch.tv")); break;
        case "RECONNECT": attempt = 0; reconnect(); break;
        case "ROOMSTATE":
          clearTimeout(joinTimer);
          if (m.tags["room-id"] && m.tags["room-id"] !== roomId) {
            roomId = m.tags["room-id"];
            stv.loadChannel("twitch", roomId);
            loadThirdPartyChannel(roomId);
          }
          attempt = 0;
          setStatus("Twitch", "connected to #" + channel);
          break;
        case "PRIVMSG":
        case "USERNOTICE":
        case "CLEARMSG":
        case "CLEARCHAT": handleChatLine(m); break;
        case "NOTICE":
          if (/msg_channel_suspended|msg_banned/.test(m.tags["msg-id"] || "")) setStatus("Twitch", m.params[1] || "notice", true);
          break;
      }
    };
    ws.onclose = reconnect;
    ws.onerror = reconnect;
  };
  open();
}

function handleChatLine(m) {
  switch (m.command) {
    case "PRIVMSG": handlePrivmsg(m); break;
    case "USERNOTICE": handleUsernotice(m); break;
    case "CLEARMSG": removeById(m.tags["target-msg-id"]); break;
    case "CLEARCHAT":
      // With a target user: a timeout or ban. Without: /clear.
      if (m.tags["target-user-id"]) removeByUser("twitch:" + m.tags["target-user-id"]);
      else clearPlatform("twitch");
      break;
  }
}

// Lets the demo (and tests) feed raw IRC lines through the real handlers.
export function feedTwitchLine(line) {
  handleChatLine(parseIrc(line));
}
