// Draws emoji as Twemoji images (jdecked/twemoji, CC-BY 4.0) so they look the same
// on every PC instead of depending on the system emoji font.

const BASE = "https://cdn.jsdelivr.net/gh/jdecked/twemoji@16.0.1/assets/svg/";

// One emoji: a flag pair, a keycap, or a pictograph with optional variation selector,
// skin tone, tag sequence (England/Scotland/Wales flags) and ZWJ joins.
// Kept to features old OBS builds (CEF 103) understand: no /v flag.
const PART = "\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier})?[\\u{E0020}-\\u{E007F}]*";
const EMOJI_RE = new RegExp(
  `\\p{Regional_Indicator}{2}|[#*0-9]\\uFE0F?\\u20E3|${PART}(?:\\u200D${PART})*`,
  "gu",
);
const TEXT_STYLE = /^\p{Extended_Pictographic}$/u;
const PRESENTATION = /\p{Emoji_Presentation}/u;

// Symbols like ©, ®, ™ and arrows are text by default; only draw them when the sender
// asked for the emoji form (U+FE0F) — otherwise leave them as plain characters.
function isEmoji(s) {
  if (!TEXT_STYLE.test(s)) return true;
  return PRESENTATION.test(s) || s.codePointAt(0) >= 0x2600;
}

// Twemoji's file name: code points in hex, dropping U+FE0F unless it is a ZWJ sequence.
function fileName(s) {
  const raw = s.includes("‍") ? s : s.replace(/️/g, "");
  return [...raw].map((c) => c.codePointAt(0).toString(16)).join("-");
}

const failed = new Set();

function emojiImg(s, name) {
  const img = document.createElement("img");
  img.className = "emoji";
  img.alt = s;
  img.draggable = false;
  img.decoding = "async";
  img.src = BASE + name + ".svg";
  img.onerror = () => {
    failed.add(name);
    // Inside an emote stack (a zero-width emote on it) keep an element so it stays under the overlay.
    const inStack = img.parentElement?.classList.contains("emote-stack");
    img.replaceWith(inStack ? Object.assign(document.createElement("span"), { className: "emoji-text", textContent: s }) : document.createTextNode(s));
  };
  return img;
}

// Appends text to parent, with each emoji drawn as an image.
export function appendText(parent, text) {
  if (!text) { parent.append(document.createTextNode(text)); return; }
  let last = 0;
  for (const m of text.matchAll(EMOJI_RE)) {
    const s = m[0];
    const name = fileName(s);
    if (!isEmoji(s) || failed.has(name)) continue;
    if (m.index > last) parent.append(document.createTextNode(text.slice(last, m.index)));
    parent.append(emojiImg(s, name));
    last = m.index + s.length;
  }
  if (last < text.length) parent.append(document.createTextNode(text.slice(last)));
}

// A span holding text with emoji as images.
export function emojiSpan(cls, text) {
  const s = document.createElement("span");
  if (cls) s.className = cls;
  appendText(s, text);
  return s;
}
