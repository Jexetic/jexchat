// Optional text filters: links -> [link], swear words -> asterisks (endings like -ing/-ed stay visible).
import { config } from "./config.js";

// URLs with a scheme or www., and bare domains with a common TLD (twitch.tv/x, discord.gg/abc).
export const LINK = /\b(?:https?:\/\/|www\.)[^\s]+|\b(?:[a-z0-9-]+\.)+(?:com|net|org|tv|gg|io|co|me|ly|be|app|dev|xyz|link|live|info|us|uk|ca|de|fr|ru|tk|to|cc|gl|ai|shop|store|site|online|fun|club|biz)\b(?:\/[^\s]*)?/gi;

// Word stems; each also matches longer forms (fucking, shitty, …). Matched at the start of a word,
// so "class", "scunthorpe" or "cockpit" style false positives are kept to the listed exceptions.
const STEMS = [
  "fuck", "fuk", "fck", "fcuk", "motherf", "shit", "sh1t", "bullshit", "bitch", "b1tch", "cunt", "c0ck", "cocksuck", "dick", "d1ck",
  "pussy", "puss1", "asshole", "arsehole", "bastard", "slut", "whore", "wank", "twat", "prick", "jizz", "cum", "dildo",
  "nigg", "n1gg", "nigga", "fag", "f4g", "faggot", "retard", "tranny", "kike", "spic", "chink", "gook", "wetback", "beaner", "coon", "dyke",
];
// Whole words only (would hit innocent words as stems).
const WORDS = ["arse", "cock", "cocks", "tits", "titties", "boob", "boobs", "piss", "pissed", "hoe", "hoes"];
// Real words that start with a stem.
const ALLOW = new Set(["dickens", "dickinson", "cumulative", "cumbersome", "cumin", "cumberland", "cumbria", "fukushima", "fukuoka", "retardant", "retardation", "cucumber", "document", "spicy", "spice", "spices", "spiced", "spicier", "spiciest", "cocktail", "cocktails", "cockpit", "shitake", "shiitake", "prickly", "pussycat", "fagin", "coonhound", "raccoon", "scunthorpe", "assassin", "assess", "assessment", "assist", "assistant", "assume", "class", "pass", "bass", "grass", "mass"]);

// Slurs stay fully hidden: a visible ending would still give the word away.
const SLURS = new Set(["nigg", "n1gg", "nigga", "fag", "f4g", "faggot", "retard", "tranny", "kike", "spic", "chink", "gook", "wetback", "beaner", "coon", "dyke"]);
// Roots to hide when a word is root + common ending ("fucking" -> "****ing"). Longer roots are
// tried first, so "motherfucker" hides "motherfuck" and keeps "er".
const ROOTS = [...STEMS, ...WORDS, "motherfuck", "cocksucker", "cocksuck"]
  .filter((r) => !SLURS.has(r))
  .sort((a, b) => b.length - a.length);
const ENDING = /^(?:s|es|ed|d|ing|ings|in|er|ers|y|ty|ie|ies|ier|iest|ish)$/;

// Hide a matched swear word. Only the root goes when the rest is a plain ending; a doubled last
// letter goes with the root ("shitting" -> "*****ing"). Anything else is hidden whole.
function mask(w) {
  const low = w.toLowerCase();
  if (ALLOW.has(low)) return w;
  const chars = [...w];
  if (![...SLURS].some((s) => low.startsWith(s))) {
    for (const root of ROOTS) {
      if (!low.startsWith(root) || low.length === root.length) continue;
      let cut = root.length;
      let rest = low.slice(cut);
      if (!ENDING.test(rest) && rest[0] === root.at(-1)) { cut += 1; rest = rest.slice(1); }
      if (ENDING.test(rest)) return "*".repeat(cut) + chars.slice(cut).join("");
    }
  }
  return "*".repeat(chars.length);
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const extra = (config.censorWords || []).map(esc);
const SWEAR = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:(?:${STEMS.map(esc).join("|")})[\\p{L}\\p{N}]*|(?:${[...WORDS.map(esc), ...extra].join("|")})(?![\\p{L}\\p{N}]))`,
  "giu",
);

export function cleanText(text) {
  if (!text) return text;
  if (config.hideLinks) text = text.replace(LINK, "[link]");
  if (config.censor) {
    text = text.replace(SWEAR, mask);
  }
  return text;
}

// Only the swear filter: for usernames (a name can't hold a link) and Streamer.bot system messages.
export function cleanName(name) {
  if (!name || !config.censor) return name;
  return name.replace(SWEAR, mask);
}

export const filtersOn = () => config.hideLinks || config.censor;
