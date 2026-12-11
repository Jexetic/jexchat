// Optional text filters: links -> [link], swear words -> asterisks.
import { config } from "./config.js";

// URLs with a scheme or www., and bare domains with a common TLD (twitch.tv/x, discord.gg/abc).
const LINK = /\b(?:https?:\/\/|www\.)[^\s]+|\b(?:[a-z0-9-]+\.)+(?:com|net|org|tv|gg|io|co|me|ly|be|app|dev|xyz|link|live|info|us|uk|ca|de|fr|ru|tk|to|cc|gl|ai|shop|store|site|online|fun|club|biz)\b(?:\/[^\s]*)?/gi;

// Word stems; each also matches longer forms (fucking, shitty, …). Matched at the start of a word,
// so "class", "scunthorpe" or "cockpit" style false positives are kept to the listed exceptions.
const STEMS = [
  "fuck", "fuk", "fck", "fcuk", "motherf", "shit", "sh1t", "bullshit", "bitch", "b1tch", "cunt", "c0ck", "cocksuck", "dick", "d1ck",
  "pussy", "puss1", "asshole", "arsehole", "bastard", "slut", "whore", "wank", "twat", "prick", "jizz", "cum", "dildo",
  "nigg", "n1gg", "nigga", "fag", "f4g", "faggot", "retard", "tranny", "kike", "spic", "chink", "gook", "wetback", "beaner", "coon", "dyke",
];
// Whole words only (would hit innocent words as stems).
const WORDS = ["ass", "asses", "arse", "cock", "cocks", "tits", "titties", "boob", "boobs", "piss", "pissed", "hoe", "hoes"];
// Real words that start with a stem.
const ALLOW = new Set(["dickens", "dickinson", "cumulative", "cumbersome", "cumin", "retardant", "retardation", "cucumber", "document", "spicy", "spice", "spices", "cocktail", "cocktails", "cockpit", "shitake", "shiitake", "prickly", "pussycat", "fagin", "coonhound", "raccoon", "scunthorpe", "assassin", "assess", "assessment", "assist", "assistant", "assume", "class", "pass", "bass", "grass", "mass"]);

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
    text = text.replace(SWEAR, (w) => (ALLOW.has(w.toLowerCase()) ? w : "*".repeat([...w].length)));
  }
  return text;
}

// Usernames only get the swear filter (a name can't hold a link).
export function cleanName(name) {
  if (!name || !config.censor) return name;
  return name.replace(SWEAR, (w) => (ALLOW.has(w.toLowerCase()) ? w : "*".repeat([...w].length)));
}

export const filtersOn = () => config.hideLinks || config.censor;
