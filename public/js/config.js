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

export const config = {
  twitch: (p.get("twitch") || "").trim().toLowerCase().replace(/^#/, ""),
  kick: (p.get("kick") || "").trim().toLowerCase(),

  // Manual Kick ids, for when the channel lookup is blocked.
  kickChatroom: (p.get("kickchatroom") || "").trim(),
  kickChannel: (p.get("kickchannel") || "").trim(),
  kickUser: (p.get("kickuser") || "").trim(),

  size: int("size", 20),          // font size in px
  emoteScale: num("emotescale", 1), // emote size multiplier, relative to the font
  max: int("max", 40),            // messages kept on screen
  pinTime: Math.max(0, int("pintime", 10)), // seconds subs/bits/etc. stay on screen before chat can push them off
  fade: int("fade", 30),           // seconds before a message hides, 0 = never
  twitchIcon: bool("twitchicon", bool("icons", false)), // Twitch logo before names
  kickIcon: bool("kickicon", bool("icons", false)),     // Kick logo before names
  badges: bool("badges", true),
  background: bool("bg", false),         // box behind each message
  outline: int("outline", 1),           // text outline thickness in px, 0 = none
  shadow: bool("shadow", false),         // drop shadow under text
  hideCommands: bool("hidecmds", false),
  ignore: new Set(list("ignore")),
  system: bool("system", true),   // subs, gifts, raids, watch streaks…
  replies: bool("replies", true),
  hideLinks: bool("hidelinks", false), // replace links with [link]
  censor: bool("censor", false),       // replace swear words with ****
  censorWords: list("censorwords"),    // extra words to censor (whole words)
  redeems: bool("redeems", true),  // highlight channel point redemptions that come with text
  dedupe: bool("dedupe", true),   // a user repeating the same message pulses the existing row instead
  combo: bool("combo", true),     // collapse repeated emote-only messages into a counter
  gifs: bool("gifs", true),       // Twitch chat GIFs (Tier 2/3 subs)
  gifHeight: int("gifheight", 140), // max GIF height in px
  sevenTV: bool("7tv", true),
  paints: bool("paints", true),
  stvBadges: bool("7tvbadges", true),
  personal: bool("personal", true),
  bttv: bool("bttv", true),
  ffz: bool("ffz", true),
  modifiers: bool("modifiers", true), // BTTV w! h! v! … and FFZ ffzW ffzSpin …
  extBadges: bool("extbadges", true), // BTTV and FFZ badges (Twitch users)
  sharedChat: bool("shared", true), // show messages from Twitch shared chat partners
  // Animations (only the combo pop is on by default).
  animIn: pick("animin", ["none", "fade", "slideup", "slideleft", "slideright", "pop"], "none"),
  animOut: pick("animout", ["none", "fade", "slideleft", "slideright", "shrink"], "none"),
  animSpeed: Math.min(3000, Math.max(50, int("animspeed", 600))), // ms
  smooth: bool("smooth", false),        // older messages glide up instead of jumping
  comboBump: bool("combobump", true),  // combo counter pops when it goes up
  pronouns: bool("pronouns", false),   // Twitch pronouns from pronouns.alejo.io
  status: bool("status", false),
  demo: bool("demo", false),
};
