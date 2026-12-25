// Reads overlay settings from the URL query string.
// Every option has a default, so /overlay.html?twitch=name is enough to start.

const p = new URLSearchParams(location.search);

const bool = (key, def) => {
  const v = p.get(key);
  if (v === null) return def;
  return v === "1" || v === "true";
};
const int = (key, def) => {
  const n = parseInt(p.get(key) ?? "", 10);
  return Number.isFinite(n) ? n : def;
};
const num = (key, def) => {
  const n = parseFloat(p.get(key) ?? "");
  return Number.isFinite(n) && n > 0 ? n : def;
};
const pick = (key, options, def) => {
  const v = (p.get(key) || "").toLowerCase();
  return options.includes(v) ? v : def;
};
const list = (key) =>
  (p.get(key) || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

// YouTube chat comes from Streamer.bot on the streaming PC: `youtube` (any value but 0/false,
// so old `youtube=@handle` URLs keep working) turns it on, `streamerbot` sets its WebSocket
// server's host:port. Returns that address, or "" when YouTube is off.
export function youtubeAddress(on, addr) {
  if (on == null || /^(|0|false|off|no)$/i.test(on.trim())) return "";
  const a = String(addr || "").trim().replace(/^wss?:\/\//i, "").replace(/\/.*$/, "");
  return a && !/^(1|true|on|yes)$/i.test(a) ? a : "127.0.0.1:8080";
}

// Legacy YouTube relay (`ytlegacy`): an @handle, a channel ID (UC…), a video ID, or a
// youtube.com link holding one of those. Anything else is taken as a handle.
export function youtubeChannel(raw) {
  const v = String(raw || "").trim();
  if (!v) return "";
  const handle = v.match(/@([\w.-]+)/);
  if (handle) return "@" + handle[1];
  const chan = v.match(/(UC[\w-]{22})/);
  if (chan) return chan[1];
  const vid = v.match(/(?:v=|youtu\.be\/|\/live\/)([\w-]{11})/);
  if (vid) return vid[1];
  if (/^[\w-]{11}$/.test(v)) return v; // the setup page always writes handles with their @
  const name = v.replace(/^.*youtube\.com\//i, "").replace(/[/?#].*$/, "");
  return name ? "@" + name : "";
}

// Every option's default, by its URL name. The setup page (/create/chat) reads
// these too, so the generator and the overlay can never disagree.
// Everything else (outline, max messages, event time, animation,
// 7TV/BTTV/FFZ, subs, shared chat, GIFs, replies…) is fixed.
export const DEFAULTS = {
  size: 20, emotescale: 1, fade: 30, twitchicon: false, kickicon: false,
  pronouns: false, hidelinks: false, censor: false, demo: false, youtube: false, youtubeicon: false,
};
const D = DEFAULTS;

// Emote wall (/emotewall) options. It also reads twitch, kick, ignore and demo from below.
export const WALL_DEFAULTS = {
  emotesize: 72,  // emote height in px
  speed: 8,       // seconds an emote takes to cross the screen
  direction: "up", // up, down, left, right or random
  permsg: 5,      // most emotes taken from one message
  maxemotes: 60,  // most emotes on screen at once; extra ones are skipped
  sway: true,     // gentle side to side drift
  system: true,   // emotes from sub and resub messages
};
const W = WALL_DEFAULTS;
export const wall = {
  emoteSize: Math.min(400, Math.max(16, int("emotesize", W.emotesize))),
  speed: Math.min(60, Math.max(1, num("speed", W.speed))),
  direction: pick("direction", ["up", "down", "left", "right", "random"], W.direction),
  perMsg: Math.max(1, int("permsg", W.permsg)),
  maxEmotes: Math.max(1, int("maxemotes", W.maxemotes)),
  sway: bool("sway", W.sway),
  system: bool("system", W.system),
};

// Alerts overlay (/alerts) options. It also reads twitch, kick, size, emotescale and demo from below.
export const ALERT_DEFAULTS = {
  size: 20, emotescale: 1,
  time: 6,          // seconds each alert stays on screen
  position: "top",  // top, middle or bottom of the browser source
  minbits: 0,       // cheers below this many bits are skipped (0 = all)
  minkicks: 0,      // Kick gifts below this many Kicks are skipped (0 = all)
  // Which alerts show, one per type: all off until ticked
  sub: false, gift: false, raid: false, bits: false, streak: false, announcement: false, charity: false, follow: false,
  // Image or GIF links shown above the box, one per type of alert ("" = none)
  imgsub: "", imggift: "", imgraid: "", imgbits: "", imgstreak: "", imgannouncement: "", imgcharity: "", imgfollow: "",
  // Sound links played with the alert ("" = none), and how loud (0 to 100)
  sndsub: "", sndgift: "", sndraid: "", sndbits: "", sndstreak: "", sndannouncement: "", sndcharity: "", sndfollow: "",
  volsub: 50, volgift: 50, volraid: 50, volbits: 50, volstreak: 50, volannouncement: 50, volcharity: 50, volfollow: 50,
};
const A = ALERT_DEFAULTS;
export const alerts = {
  time: Math.min(300, Math.max(1, num("time", A.time))),
  position: pick("position", ["top", "middle", "bottom"], A.position),
  minBits: Math.max(0, int("minbits", A.minbits)),
  minKicks: Math.max(0, int("minkicks", A.minkicks)),
  on: (type) => !!type && bool(type, A[type]),
  image: (type) => (p.get("img" + type) || "").trim(),
  sound: (type) => (p.get("snd" + type) || "").trim(),
  volume: (type) => Math.min(100, Math.max(0, int("vol" + type, A["vol" + type]))) / 100,
};

// Emote combos overlay (/combos) options. It also reads twitch, kick, size, emotescale, ignore and demo from below.
export const COMBO_DEFAULTS = {
  size: 20, emotescale: 1,
  count: 5,    // how many people must send the emote...
  within: 10,  // ...within this many seconds
  stay: 5,     // seconds a combo stays after the count last went up
  repeats: false, // count every message, so one person can count more than once
};
const C = COMBO_DEFAULTS;
export const combos = {
  count: Math.max(2, int("count", C.count)),
  within: Math.min(600, Math.max(1, num("within", C.within))),
  stay: Math.min(300, Math.max(1, num("stay", C.stay))),
  repeats: bool("repeats", C.repeats),
};

export const config = {
  twitch: (p.get("twitch") || "").trim().toLowerCase().replace(/^#/, ""),
  kick: (p.get("kick") || "").trim().toLowerCase(),
  youtube: youtubeAddress(p.get("youtube"), p.get("streamerbot")), // Streamer.bot host:port, "" = off (setup page checkbox writes youtube=1)
  // Streamer.bot connection (chat overlay only): on with YouTube, or with `streamerbot` alone
  // (`streamerbot=1` for the default address) for system messages sent from its actions and Twitch reward names.
  streamerbot: youtubeAddress(p.get("youtube"), p.get("streamerbot")) || youtubeAddress(p.get("streamerbot"), p.get("streamerbot")),
  ytLegacy: youtubeChannel(p.get("ytlegacy")), // old relay Worker: @handle, channel ID or video ID; wins over `youtube` (URL only)

  // Manual Kick ids, for when the channel lookup is blocked.
  kickChatroom: (p.get("kickchatroom") || "").trim(),
  kickChannel: (p.get("kickchannel") || "").trim(),
  kickUser: (p.get("kickuser") || "").trim(),

  size: Math.min(300, Math.max(6, int("size", D.size))),          // font size in px
  emoteScale: Math.min(10, num("emotescale", D.emotescale)), // emote size multiplier, relative to the font
  // Dock mode (dock=1, URL only): scrollable chat on a dark background, for reading chat in a browser.
  // Messages stay unless fade= is also given.
  dock: bool("dock", false),
  fade: int("fade", bool("dock", false) ? 0 : D.fade), // seconds before a message hides, 0 = never
  // Seconds an event stays pinned above the chat (URL only, not on the setup page). 0 = never pin, the default.
  pin: Math.max(0, int("pin", 0)),
  combos: bool("combos", true), // collapse repeated emote-only messages into a combo row (URL only)
  twitchIcon: bool("twitchicon", bool("icons", D.twitchicon)), // Twitch logo before names
  kickIcon: bool("kickicon", bool("icons", D.kickicon)),     // Kick logo before names
  youtubeIcon: bool("youtubeicon", bool("icons", D.youtubeicon)), // YouTube logo before names
  ignore: new Set(list("ignore")),
  hideLinks: bool("hidelinks", D.hidelinks), // replace links with [link]
  censor: bool("censor", D.censor),       // replace swear words with ****
  censorWords: list("censorwords"),    // extra words to censor (whole words)
  pronouns: bool("pronouns", D.pronouns),   // Twitch pronouns from pronouns.alejo.io
  demo: bool("demo", D.demo),
};
