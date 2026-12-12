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

// Every option's default, by its URL name. The setup page (/create) reads
// these too, so the generator and the overlay can never disagree.
export const DEFAULTS = {
  size: 20, emotescale: 1, max: 40, pintime: 10, fade: 30, gifheight: 140,
  outline: 1, shadow: false, bg: false, twitchicon: false, kickicon: false, badges: true, replies: true,
  system: true, shared: true, hidecmds: false, combo: true, dedupe: true, gifs: true, redeems: true,
  hidelinks: false, censor: false,
  "7tv": true, personal: true, paints: true, "7tvbadges": true,
  bttv: true, ffz: true, modifiers: true, extbadges: true,
  animin: "none", animspeed: 600, smooth: false, combobump: true,
  pronouns: false, subgradient: false, vipgradient: false, modgradient: false, twemoji: true, demo: false,
};
const D = DEFAULTS;

// Emote wall (/emotewall) options. It also reads twitch, kick, 7tv, personal, bttv, ffz,
// modifiers, ignore and demo from the options above.
export const WALL_DEFAULTS = {
  emotesize: 72,  // emote height in px
  speed: 8,       // seconds an emote takes to cross the screen
  direction: "up", // up, down, left, right or random
  permsg: 5,      // most emotes taken from one message
  maxemotes: 60,  // most emotes on screen at once; extra ones are skipped
  sway: true,     // gentle side to side drift
};
const W = WALL_DEFAULTS;
export const wall = {
  emoteSize: Math.min(400, Math.max(16, int("emotesize", W.emotesize))),
  speed: Math.min(60, Math.max(1, num("speed", W.speed))),
  direction: pick("direction", ["up", "down", "left", "right", "random"], W.direction),
  perMsg: Math.max(1, int("permsg", W.permsg)),
  maxEmotes: Math.max(1, int("maxemotes", W.maxemotes)),
  sway: bool("sway", W.sway),
};

export const config = {
  twitch: (p.get("twitch") || "").trim().toLowerCase().replace(/^#/, ""),
  kick: (p.get("kick") || "").trim().toLowerCase(),

  // Manual Kick ids, for when the channel lookup is blocked.
  kickChatroom: (p.get("kickchatroom") || "").trim(),
  kickChannel: (p.get("kickchannel") || "").trim(),
  kickUser: (p.get("kickuser") || "").trim(),

  size: int("size", D.size),          // font size in px
  emoteScale: num("emotescale", D.emotescale), // emote size multiplier, relative to the font
  max: int("max", D.max),            // messages kept on screen
  pinTime: Math.max(0, int("pintime", D.pintime)), // seconds subs/bits/etc. stay on screen before chat can push them off
  fade: int("fade", D.fade),           // seconds before a message hides, 0 = never
  twitchIcon: bool("twitchicon", bool("icons", D.twitchicon)), // Twitch logo before names
  kickIcon: bool("kickicon", bool("icons", D.kickicon)),     // Kick logo before names
  badges: bool("badges", D.badges),
  background: bool("bg", D.bg),         // box behind each message
  outline: int("outline", D.outline),           // text outline thickness in px, 0 = none
  shadow: bool("shadow", D.shadow),         // drop shadow under text
  hideCommands: bool("hidecmds", D.hidecmds),
  ignore: new Set(list("ignore")),
  system: bool("system", D.system),   // subs, gifts, raids, watch streaks…
  replies: bool("replies", D.replies),
  hideLinks: bool("hidelinks", D.hidelinks), // replace links with [link]
  censor: bool("censor", D.censor),       // replace swear words with ****
  censorWords: list("censorwords"),    // extra words to censor (whole words)
  redeems: bool("redeems", D.redeems),  // highlight channel point redemptions that come with text
  dedupe: bool("dedupe", D.dedupe),   // a user repeating the same message pulses the existing row instead
  combo: bool("combo", D.combo),     // collapse repeated emote-only messages into a counter
  gifs: bool("gifs", D.gifs),       // Twitch chat GIFs (Tier 2/3 subs)
  gifHeight: int("gifheight", D.gifheight), // max GIF height in px
  sevenTV: bool("7tv", D["7tv"]),
  paints: bool("paints", D.paints),
  stvBadges: bool("7tvbadges", D["7tvbadges"]),
  personal: bool("personal", D.personal),
  bttv: bool("bttv", D.bttv),
  ffz: bool("ffz", D.ffz),
  modifiers: bool("modifiers", D.modifiers), // BTTV w! h! v! … and FFZ ffzW ffzSpin …
  extBadges: bool("extbadges", D.extbadges), // BTTV and FFZ badges (Twitch users)
  subGradient: bool("subgradient", D.subgradient), // subs' names shimmer in a gradient of their own colour
  vipGradient: bool("vipgradient", D.vipgradient), // same for VIPs
  modGradient: bool("modgradient", D.modgradient), // same for mods
  twemoji: bool("twemoji", D.twemoji), // draw emoji as Twemoji images instead of the system font
  sharedChat: bool("shared", D.shared), // show messages from Twitch shared chat partners
  // Animations (only the combo pop is on by default).
  animIn: pick("animin", ["none", "fade", "slideup", "slideleft", "slideright", "pop"], D.animin),
  animSpeed: Math.min(3000, Math.max(50, int("animspeed", D.animspeed))), // ms
  smooth: bool("smooth", D.smooth),        // older messages glide up instead of jumping
  comboBump: bool("combobump", D.combobump),  // combo counter pops when it goes up
  pronouns: bool("pronouns", D.pronouns),   // Twitch pronouns from pronouns.alejo.io
  demo: bool("demo", D.demo),
};
