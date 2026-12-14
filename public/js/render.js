// Builds and removes chat rows in the DOM.
import { config } from "./config.js";
import { stv } from "./seventv.js";
import { tokenize } from "./tokenize.js";
import { cleanText, cleanName } from "./filter.js";
import { pronounsFor } from "./pronouns.js";
import { appendText, emojiSpan } from "./emoji.js";

const chat = document.getElementById("chat");
const pins = document.getElementById("pins");
// Rows in the chat and in the pinned area.
const allRows = (sel) => [...chat.querySelectorAll(sel), ...(pins ? pins.querySelectorAll(sel) : [])];

// ---------- look ----------
document.documentElement.style.setProperty("--font-size", config.size + "px");
document.documentElement.style.setProperty("--emote-scale", String(config.emoteScale));
document.documentElement.style.setProperty("--gif-h", config.gifHeight + "px");
document.body.classList.toggle("hide-twitch-icon", !config.twitchIcon);
document.body.classList.toggle("hide-kick-icon", !config.kickIcon);
document.documentElement.style.setProperty("--anim-ms", config.animSpeed + "ms");
if (config.animIn !== "none") document.body.classList.add("in-" + config.animIn);

// Thick outline: text-shadows in a ring around the glyphs.
{
  const r = Math.max(0, config.outline);
  const ring = [];
  if (r > 0) {
    const steps = Math.max(8, Math.round(r * 8));
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      ring.push(`${(Math.cos(a) * r).toFixed(2)}px ${(Math.sin(a) * r).toFixed(2)}px 0 #000`);
    }
  }
  document.documentElement.style.setProperty("--text-outline", ring.length ? ring.join(", ") : "none");
  // Gradient names are clipped backgrounds, which text-shadow would cover; they get the outline as filters.
  const f = r > 0 ? [[r, 0], [-r, 0], [0, r], [0, -r]].map(([x, y]) => `drop-shadow(${x}px ${y}px 0 #000)`) : [];
  document.documentElement.style.setProperty("--outline-filter", f.length ? f.join(" ") : "none");

}

// ---------- other pages ----------
// The emote wall reuses the Twitch and Kick connections but draws its own thing:
// when a hook is set, messages, notices and removals go to it instead of the chat.
export const hooks = { message: null, system: null, status: null, removeById: null, removeByUser: null, clearPlatform: null };

// ---------- connection notices ----------
// Connects, disconnects and errors appear as small notice lines in chat, which fade like
// messages do. A drop that recovers within a few seconds (Twitch's RECONNECT, Kick's token
// refresh) shows nothing at all.
const conn = {};
const DOWN_GRACE = 5000;
function notice(platform, text, isError = false) {
  const row = el("div", `msg notice ${platform.toLowerCase()}${isError ? " error" : ""}`);
  row.append(el("span", "notice-text", text));
  insertRow(row);
  current = null;
  trim();
  scheduleFade(row);
}
export function setStatus(platform, text, isError = false) {
  console.log(`[overlay] ${platform}: ${text}`);
  if (hooks.status) return hooks.status(platform, text, isError);
  const s = (conn[platform] ||= { up: false, ever: false, downShown: false, timer: null, lastError: "" });
  if (isError) {
    if (s.lastError !== text) notice(platform, `${platform}: ${text}`, true);
    s.lastError = text;
    return;
  }
  if (/^connected/.test(text)) {
    clearTimeout(s.timer);
    s.timer = null;
    if (s.up) return; // e.g. Twitch re-sends ROOMSTATE when chat settings change
    s.up = true;
    s.lastError = "";
    if (!s.ever) notice(platform, `Connected to ${platform} chat (${text.replace(/^connected to /, "")})`);
    else if (s.downShown) notice(platform, `Reconnected to ${platform} chat`);
    s.ever = true;
    s.downShown = false;
  } else if (/^disconnected/.test(text) && !s.ever && !s.downShown && !s.timer) {
    // Never got in: say so once if it keeps failing.
    s.timer = setTimeout(() => {
      s.timer = null;
      if (s.up) return;
      s.downShown = true;
      notice(platform, `Can't reach ${platform} chat yet. Retrying…`, true);
    }, DOWN_GRACE);
  } else if (/^disconnected/.test(text) && s.up) {
    s.up = false;
    clearTimeout(s.timer);
    s.timer = setTimeout(() => {
      if (s.up) return;
      s.downShown = true;
      notice(platform, `Disconnected from ${platform} chat. Reconnecting…`, true);
    }, DOWN_GRACE);
  }
}

// ---------- helpers ----------
export const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

const PALETTE = ["#ff7a7a", "#ffb86b", "#ffe66b", "#9cff7a", "#6bffd6", "#6bc7ff", "#9b8cff", "#e88cff", "#ff8cc6", "#c9f27a"];
function fallbackColor(name) {
  let h = 0;
  for (const ch of name || "") h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}
// Lift very dark name colours so they stay readable on a dark background.
function readable(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return null;
  const n = parseInt(m[1], 16);
  let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (lum < 90) {
    // Too dark to read against a black outline: mix in white until it is bright enough.
    const f = (110 - lum) / (255 - lum);
    r += (255 - r) * f; g += (255 - g) * f; b += (255 - b) * f;
  }
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

// The second gradient colour: the same colour turned 60° round the colour wheel and shifted in
// lightness, so the shimmer is clearly visible. Greys and white (no hue to turn) get a darker or
// lighter grey instead; colours that look bright get a much darker partner so the shimmer still shows.
function subPartner([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  let h = 0, s = 0;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  // How bright the colour looks (yellow and green look far brighter than blue at the same HSL lightness).
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (s < 0.15) return `hsl(${Math.round(h)},${Math.round(s * 100)}%,${Math.round((l > 0.6 ? l - 0.5 : l + 0.35) * 100)}%)`;
  // Bright colours get a clearly darker partner; darker ones a lighter partner.
  const l2 = luma > 0.55 ? 0.4 : Math.min(0.82, Math.max(0.45, l > 0.66 ? l - 0.3 : l + 0.22));
  return `hsl(${Math.round(h + 60) % 360},${Math.round(Math.min(1, s + 0.15) * 100)}%,${Math.round(l2 * 100)}%)`;
}

// Sets a row's name colour, and for subs/VIPs/mods (when their shimmer is on) a second colour for the moving gradient.
function setNameColor(row, color, fallbackName, roles = {}) {
  const c = readable(color) || fallbackColor(fallbackName);
  row.style.setProperty("--name-color", c);
  if (!((config.subGradient && roles.sub) || (config.vipGradient && roles.vip) || (config.modGradient && roles.mod))) return;
  const m = /rgb\((\d+),(\d+),(\d+)\)/.exec(c) || /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c);
  if (!m) return;
  const rgb = m.slice(1, 4).map((v) => (c.startsWith("rgb") ? +v : parseInt(v, 16)));
  row.style.setProperty("--name-color2", subPartner(rgb));
  row.classList.add("subgrad");
}

// Emote modifier effects. Static ones go on the image; moving ones go on the
// stack so a zero-width emote on top moves with it.
const MOVING = new Set(["spin", "slide", "arrive", "leave", "jam", "bounce", "shake", "rainbow"]);

function emoteImg(f, { onStack = false } = {}) {
  const img = el("img", "emote");
  img.src = f.src;
  if (f.srcset) img.srcset = f.srcset;
  img.alt = f.name;
  img.decoding = "async";
  // A broken emote shows its name as plain text: the whole stack goes when the
  // base emote breaks, a broken zero-width emote just drops off.
  img.onerror = () => {
    const stack = img.parentElement;
    if (img.classList.contains("zw")) img.remove();
    else if (stack?.classList.contains("emote-stack") && stack.firstElementChild === img) stack.replaceWith(document.createTextNode(f.name));
    else img.replaceWith(document.createTextNode(f.name));
  };
  for (const fx of f.effects || []) {
    if (onStack && MOVING.has(fx)) continue;
    img.classList.add("fx-" + fx);
  }
  // Emotes wider than 3:1 are shrunk as a whole (same shape) so they're no
  // wider than a 3:1 emote, and their box shrinks with them. When the shape is
  // known up front the emote gets its width before it loads, so the line
  // doesn't re-wrap when it arrives.
  if (!f.effects?.includes("wide")) {
    const setShape = (ar) => {
      if (!(ar > 0)) return;
      img.style.aspectRatio = String(ar);
      if (ar > 3) { img.style.setProperty("--ar", ar); img.classList.add("capped"); }
    };
    setShape(f.ar);
    img.addEventListener("load", () => {
      if (img.naturalHeight) setShape(img.naturalWidth / img.naturalHeight);
    }, { once: true });
  }
  if (f.effects?.includes("wide")) {
    // Twice as wide as the emote's own shape.
    img.addEventListener("load", () => {
      if (img.naturalHeight) img.style.width = `${(img.naturalWidth / img.naturalHeight) * img.clientHeight * 2}px`;
    }, { once: true });
  }
  return img;
}

// Renders fragments, stacking zero-width emotes on top of the emote before them.
export function renderFragments(fragments) {
  const out = document.createDocumentFragment();
  let lastStack = null;      // the most recent emote stack
  let pendingSpace = null;   // whitespace seen right after that stack

  for (const f of fragments) {
    if (f.type === "gif") {
      const img = el("img", "gif");
      img.src = f.src;
      img.alt = img.title = f.name || "GIF";
      img.decoding = "async";
      img.onerror = () => img.replaceWith(document.createTextNode(`[${f.name || "GIF"}]`));
      out.append(img);
      lastStack = null;
      pendingSpace = null;
      continue;
    }
    if (f.type === "cheer") {
      // Twitch cheermote: the animated gem, then the amount in the tier colour.
      const c = el("span", "cheer");
      const img = el("img", "cheer-img");
      img.src = f.src;
      img.srcset = f.srcset;
      img.alt = img.title = f.name;
      img.decoding = "async";
      img.onerror = () => c.replaceWith(document.createTextNode(f.name));
      const amount = el("span", "cheer-bits", String(f.bits));
      amount.style.color = f.color;
      c.append(img, amount);
      out.append(c);
      lastStack = null;
      pendingSpace = null;
      continue;
    }
    if (f.type === "emote") {
      if (f.zw && lastStack) {
        if (pendingSpace) { pendingSpace.remove(); pendingSpace = null; }
        const over = emoteImg(f);
        over.classList.add("zw");
        lastStack.append(over);
        continue;
      }
      const stack = el("span", "emote-stack");
      for (const fx of f.effects || []) if (MOVING.has(fx)) stack.classList.add("fx-" + fx);
      stack.append(emoteImg(f, { onStack: true }));
      // Shape known up front and wider than 3:1: the box is shortened with the emote.
      if (f.ar > 3 && !f.effects?.includes("wide")) { stack.style.setProperty("--ar", f.ar); stack.classList.add("capped"); }
      out.append(stack);
      lastStack = stack;
      pendingSpace = null;
    } else {
      const text = f.text;
      if (!text) continue;
      if (/^\s+$/.test(text) && lastStack) {
        pendingSpace = document.createTextNode(text);
        out.append(pendingSpace);
        continue;
      }
      appendText(out, text);
      lastStack = null;
      pendingSpace = null;
    }
  }
  return out;
}

function badgeEl(b) {
  if (b.src) {
    const img = el("img", "badge");
    img.src = b.src;
    if (b.srcset) img.srcset = b.srcset;
    img.alt = img.title = b.title || "";
    // FFZ badges are white shapes meant to sit on a coloured square.
    if (b.bg) { img.classList.add("tinted"); img.style.backgroundColor = b.bg; }
    img.onerror = () => img.remove();
    return img;
  }
  return el("span", `badge pill ${b.cls || ""}`, b.label);
}

// Adds or refreshes the 7TV paint and badge on one row.
export function applyCosmetics(row) {
  const key = row.dataset.user;
  if (!key || !config.sevenTV) return;
  const name = row.querySelector(":scope > .line .name, :scope > .name-line .name");
  const badges = row.querySelector(":scope > .line .badges, :scope > .name-line .badges");
  const c = stv.cosmeticsFor(key);

  if (name && config.paints) {
    const css = c.paint ? stv.paintStyle(c.paint) : null;
    if (css) {
      name.classList.add("painted");
      name.style.backgroundImage = css.backgroundImage;
      name.style.backgroundSize = css.backgroundSize || "";
      // Paints bring their own shadows; our outline is left off painted names.
      name.style.filter = css.filter || "none";
    } else {
      name.classList.remove("painted");
      name.style.backgroundImage = name.style.backgroundSize = name.style.filter = "";
    }
  }
  if (badges && config.stvBadges) {
    badges.querySelector(".stv-badge")?.remove();
    if (c.badge) {
      const img = badgeEl({ src: c.badge.src, srcset: c.badge.srcset, title: c.badge.title });
      img.classList.add("stv-badge");
      badges.append(img);
    }
  }
}

// Text is tokenized for 7TV at render time; the raw fragments are kept so the
// row can be redrawn if the sender's personal emotes arrive a moment later.
const rawText = new WeakMap(); // text span -> { fragments, platform, personal }
function setText(row, span, fragments, platform) {
  const key = row.dataset.user;
  const personal = stv.hasPersonal(key);
  span.replaceChildren(renderFragments(tokenize(fragments, platform, key)));
  rawText.set(span, { fragments, platform, personal });
}

export function refreshUser(key) {
  allRows(`.msg[data-user="${CSS.escape(key)}"]`).forEach((row) => {
    applyCosmetics(row);
    if (!stv.hasPersonal(key)) return;
    row.querySelectorAll(".text").forEach((span) => {
      const raw = rawText.get(span);
      if (raw && !raw.personal) setText(row, span, raw.fragments, raw.platform);
    });
  });
}

// ---------- rows ----------
const deletedIds = new Set(); // deletions that arrive before their message renders

// Adds a row at the bottom, with the entry animation if it's on.
function insertRow(row) {
  if (config.pinTime > 0 && (row.classList.contains("sys") || row.classList.contains("hl"))) {
    row.dataset.pinUntil = String(Date.now() + config.pinTime * 1000);
  }
  if (config.animIn !== "none") {
    row.classList.add("enter");
    row.addEventListener("animationend", () => row.classList.remove("enter"), { once: true });
  }
  chat.append(row);
  syncShimmer(row);
}

// Name shimmers all run on one clock: each shimmer's animation is pinned to the
// page's start time, so every name's bands and glint move together. (A CSS
// animation otherwise starts when its row appears, and moving a row restarts it.)
function syncShimmer(row) {
  if (!row.classList.contains("subgrad")) return;
  for (const n of row.querySelectorAll(".name")) for (const a of n.getAnimations()) a.startTime = 0;
}

const pinned = (row) => Number(row.dataset.pinUntil || 0) > Date.now();

function trim() {
  // Oldest first, but events still inside their keep-on-screen time are skipped.
  // Only as many events as can be pinned (PIN_MAX) are spared, so a burst of
  // events can never push out the chat messages that came after it.
  let extra = chat.children.length - config.max;
  let spared = pins ? pins.querySelectorAll(".msg:not(.out)").length : 0;
  for (const row of [...chat.children]) {
    if (extra <= 0) break;
    if (pinned(row) && !row.classList.contains("out") && spared < PIN_MAX) { spared++; continue; }
    row.remove();
    extra--;
  }
  queuePinCheck();
}

// ---------- keeping events on screen ----------
// Subs, bits, watch streaks and other highlighted rows can't be pushed off the top
// until config.pinTime has passed: once one reaches the top edge it moves into #pins,
// above the chat, and leaves when its time is up. At most PIN_MAX are pinned at once.
const PIN_MAX = 3;
let pinQueued = false;
function queuePinCheck() {
  if (!pins || config.pinTime <= 0 || pinQueued) return;
  pinQueued = true;
  requestAnimationFrame(() => { pinQueued = false; checkPins(); });
}
function checkPins() {
  const top = chat.getBoundingClientRect().top + (parseFloat(getComputedStyle(chat).paddingTop) || 0) - 1;
  for (const row of [...chat.children]) {
    if (row.getBoundingClientRect().top >= top) break; // the rest are lower down
    if (pinned(row) && !row.classList.contains("out")) {
      row.classList.remove("enter");
      pins.append(row);
      syncShimmer(row);
    }
  }
  const live = [...pins.children].filter((r) => !r.classList.contains("out"));
  for (const row of live) if (!pinned(row)) removeRow(row, true);
  const still = live.filter(pinned);
  for (let i = 0; i < still.length - PIN_MAX; i++) removeRow(still[i], true);
}
if (pins && config.pinTime > 0) {
  setInterval(checkPins, 500);
  new ResizeObserver(() => {
    document.documentElement.style.setProperty("--pins-h", pins.offsetHeight + "px");
    queuePinCheck();
  }).observe(pins);
}
function scheduleFade(row) {
  clearTimeout(row._fade);
  if (config.fade > 0) row._fade = setTimeout(() => removeRow(row, true), config.fade * 1000);
}

// ---------- spam dedupe ----------
// The same user sending the same message again (often with an invisible
// character added to get past Twitch's duplicate check) hits the row that's
// already on screen instead of adding another one.
const INVISIBLE = /[\u{E0000}-\u{E007F}\u034F\u200B-\u200F\u2060-\u2064\uFEFF\u{1D173}-\u{1D17A}]/gu;
function spamSig(m) {
  const body = m.fragments.map((f) => f.type === "text" ? f.text : (f.name || f.src || "")).join(" ")
    .replace(INVISIBLE, "").replace(/\s+/g, " ").trim().toLowerCase();
  if (!body) return "";
  return (m.action ? "/me " : "") + (m.reply ? "@" + String(m.reply.user).toLowerCase() + " " : "") + body;
}
function findDuplicate(m, sig) {
  // Only a repeat of the line right above counts: if anything else was shown
  // in between (another person, an event), the repeat gets a new line.
  const key = m.userKey || "";
  if (!key) return null;
  let last = chat.lastElementChild;
  while (last && last.classList.contains("out")) last = last.previousElementSibling;
  if (!last || last.classList.contains("sys") || last.dataset.user !== key || last._sig !== sig) return null;
  return last;
}
// Each repeat lands as its own short "hit". Repeats that arrive while a hit is
// still playing queue up (a few at most) so a burst reads as several hits, and
// each hit in a streak lands a little harder.
const HIT_QUEUE_MAX = 3;
function pulseRow(row, id) {
  if (id) row.dataset.ids = ((row.dataset.ids || "") + " " + id).trim();
  row._streak = Math.min((row._streak || 0) + 1, 6);
  if (row.classList.contains("hit")) { row._hits = Math.min((row._hits || 0) + 1, HIT_QUEUE_MAX); return; }
  playHit(row);
}
function playHit(row) {
  const line = row.querySelector(":scope > .line");
  row.style.setProperty("--hit", String(1 + (row._streak - 1) * 0.12));
  row.classList.remove("hit");
  void row.offsetWidth; // restart the animation
  row.classList.add("hit");
  if (!line || line._hitBound) return;
  line._hitBound = true;
  line.addEventListener("animationend", (e) => {
    if (e.animationName !== "dup-hit") return;
    row.classList.remove("hit");
    if (row._hits > 0) { row._hits--; playHit(row); }
  });
}

function platIcon(platform) {
  const img = el("img", `plat ${platform}`);
  img.src = `/img/${platform}.svg`;
  img.alt = platform === "twitch" ? "Twitch" : "Kick";
  return img;
}

function nameLine(m, cls) {
  const line = el("span", cls);
  line.append(platIcon(m.platform));
  const badges = el("span", "badges");
  for (const b of m.badges || []) badges.append(badgeEl(b));
  line.append(badges);
  if (config.pronouns && m.platform === "twitch" && m.login) {
    // Filled in when the lookup returns, so the message isn't held up.
    const pr = el("span", "pronouns");
    line.append(pr);
    pronounsFor(m.login).then((text) => {
      if (text) pr.textContent = text;
      else pr.remove();
    });
  }
  const name = el("span", "name", cleanName(m.user));
  line.append(name);
  return line;
}

/**
 * m = { platform, id, userKey, user, color, badges, fragments, action,
 *       highlight, reply: {user, text}, note }
 */
// Message ids already shown, so a message delivered twice (e.g. after a reconnect) shows once.
const seenIds = new Set();
function firstSighting(id) {
  if (!id) return true;
  if (seenIds.has(id)) return false;
  seenIds.add(id);
  if (seenIds.size > 2000) seenIds.delete(seenIds.values().next().value);
  return true;
}

export function addMessage(m) {
  if (hooks.message) return hooks.message(m);
  if (m.id && deletedIds.has(m.id)) return;
  if (!firstSighting(m.id)) return;
  if (config.ignore.has((m.login || m.user || "").toLowerCase())) return;
  if (config.hideCommands) {
    const first = m.fragments.find((f) => f.type !== "text" || f.text.trim());
    if (first && first.type === "text" && first.text.trimStart().startsWith("!")) return;
  }

  const spam = config.dedupe && !m.highlight && !m.note ? spamSig(m) : "";
  if (spam) {
    const dup = findDuplicate(m, spam);
    if (dup) { pulseRow(dup, m.id); return; }
  }

  // Emote-only messages may join a combo instead of getting their own row.
  const sig = config.combo && !m.action && !m.reply ? emoteOnly(tokenize(m.fragments, m.platform, m.userKey)) : null;
  if (sig && joinCombo(sig, m)) return;

  const row = el("div", `msg ${m.platform}`);
  if (m.action) row.classList.add("action");
  if (m.highlight) row.classList.add("hl", "hl-" + m.highlight);
  if (m.accent) row.classList.add("accent-" + m.accent);
  row.dataset.id = m.id || "";
  row.dataset.user = m.userKey || "";
  row._sig = spam;
  setNameColor(row, m.color, m.user, m.roles);

  if (m.note) row.append(el("div", "note", m.note));
  if (m.reply && config.replies) {
    const r = el("div", "reply");
    r.append(el("span", "reply-arrow", "↪ "), el("span", "reply-user", "@" + m.reply.user), emojiSpan("", " " + cleanText(m.reply.text || "")));
    row.append(r);
  }

  const line = el("div", "line");
  const head = nameLine(m, "meta");
  line.append(...head.childNodes);
  line.append(el("span", "sep", m.action ? " " : ": "));
  const text = el("span", "text");
  setText(row, text, m.fragments, m.platform);
  line.append(text);
  row.append(line);

  applyCosmetics(row);
  insertRow(row);
  trim();
  scheduleFade(row);
  current = sig ? { ...sig, firstRow: row, row: null, members: new Map([[m.id || row, m.userKey || m.user]]), platforms: new Set([m.platform]) } : null;
}

// ---------- emote combos ----------
// When several people send the same emote-only message back to back, the
// messages collapse into one row with a counter.
let current = null;           // the combo that can still grow
const combos = new Set();     // combo rows still on screen (for removals)

// "KEKW", "KEKW KEKW" or an emote with zero-width emotes on it -> signature.
function emoteOnly(frags) {
  const stacks = [];
  for (const f of frags) {
    if (f.type === "text") { if (f.text.trim()) return null; continue; }
    if (f.type !== "emote") return null;
    if (f.zw && stacks.length) stacks[stacks.length - 1].push(f);
    else stacks.push([f]);
  }
  if (!stacks.length) return null;
  const key = (st) => st.map((f) => f.src).join("|");
  const k = key(stacks[0]);
  if (!stacks.every((st) => key(st) === k)) return null;
  return { key: k, stack: stacks[0] };
}

function joinCombo(sig, m) {
  const c = current;
  if (!c || c.key !== sig.key) return false;
  const tail = c.row || c.firstRow;
  if (!tail.isConnected || chat.lastElementChild !== tail || tail.classList.contains("out")) return false;

  const who = m.userKey || m.user;
  if ([...c.members.values()].includes(who)) {
    // Same person again: no new row, but it doesn't count toward the combo.
    if (c.row) return true;
    return false;
  }
  c.members.set(m.id || Symbol(), who);
  c.platforms.add(m.platform);

  if (!c.row) {
    c.row = el("div", "msg combo");
    c.row.dataset.id = "";
    c.row.dataset.user = "";
    const em = el("span", "combo-emote");
    em.append(renderFragments(c.stack));
    c.count = el("span", "combo-count");
    c.row.append(em, c.count, el("span", "combo-label", "combo"));
    c.firstRow.replaceWith(c.row);
    combos.add(c);
  }
  drawCombo(c);
  return true;
}

function drawCombo(c) {
  c.count.textContent = "×" + c.members.size;
  if (config.comboBump) {
    c.count.classList.remove("bump");
    void c.count.offsetWidth; // restart the pop animation
    c.count.classList.add("bump");
  }
  clearTimeout(c.fadeTimer);
  if (config.fade > 0) c.fadeTimer = setTimeout(() => removeRow(c.row, true), config.fade * 1000);
}

// Drops members (deleted messages, timeouts, bans) from combos on screen.
function pruneCombos(test) {
  for (const c of combos) {
    if (!c.row.isConnected) { combos.delete(c); continue; }
    let changed = false;
    for (const [id, who] of c.members) if (test(id, who)) { c.members.delete(id); changed = true; }
    if (!changed) continue;
    if (c.members.size === 0) { removeRow(c.row); combos.delete(c); if (current === c) current = null; }
    else drawCombo(c);
  }
}

/**
 * n = { platform, kind, text, fragments?, user?, userKey?, color?, badges? }
 * A system notice, optionally followed by the user's own message.
 */
export function addSystem(n) {
  if (hooks.system) return hooks.system(n);
  if (!config.system) return;
  if (!firstSighting(n.id)) return;
  const row = el("div", `msg sys ${n.platform} kind-${n.kind || "notice"}`);
  row.dataset.id = n.id || "";
  row.dataset.user = n.userKey || "";
  setNameColor(row, n.color, n.user || n.text, n.roles);

  const top = el("div", "sys-text");
  top.append(platIcon(n.platform));
  top.append(emojiSpan("sys-icon", ICONS[n.kind] || "★"));
  appendText(top, cleanText(n.text));
  row.append(top);

  if (n.fragments && n.fragments.length && n.fragments.some((f) => f.type === "emote" || f.text.trim())) {
    const line = el("div", "name-line");
    const head = nameLine(n, "meta");
    line.append(...head.childNodes);
    line.append(el("span", "sep", ": "));
    const text = el("span", "text");
    setText(row, text, n.fragments, n.platform);
    line.append(text);
    row.append(line);
  }
  applyCosmetics(row);
  insertRow(row);
  current = null;
  trim();
  scheduleFade(row);
}

const ICONS = {
  sub: "★", resub: "★", subgift: "🎁", submysterygift: "🎁", giftpaidupgrade: "★",
  anongiftpaidupgrade: "★", primepaidupgrade: "★", raid: "⚑", host: "⚑",
  viewermilestone: "🔥", announcement: "📣", bitsbadgetier: "◆", kicks: "◆",
  redeem: "✦", communitypayforward: "🎁", standardpayforward: "🎁",
};

// Deletes, bans and clears vanish at once; only messages hidden by the "hide after" timer fade out.
export function removeRow(row, expired = false) {
  if (!row.isConnected || row.classList.contains("out")) return;
  row.classList.add("out");
  if (expired) row.classList.add("expire");
  if (!expired) row.remove();
  else setTimeout(() => row.remove(), 650); // the fade in overlay.css lasts 600ms, whatever animspeed is
}
export function removeById(id) {
  if (!id) return;
  if (hooks.removeById) return hooks.removeById(id);
  deletedIds.add(id);
  if (deletedIds.size > 500) deletedIds.delete(deletedIds.values().next().value);
  const q = CSS.escape(id);
  allRows(`.msg[data-id="${q}"], .msg[data-ids~="${q}"]`).forEach((r) => removeRow(r));
  pruneCombos((mid) => mid === id);
}
export function removeByUser(key) {
  if (hooks.removeByUser) return hooks.removeByUser(key);
  allRows(`.msg[data-user="${CSS.escape(key)}"]:not(.sys)`).forEach((r) => removeRow(r));
  pruneCombos((_, who) => who === key);
}
export function clearPlatform(p) {
  if (hooks.clearPlatform) return hooks.clearPlatform(p);
  allRows(`.msg.${p}`).forEach((r) => removeRow(r));
  for (const c of combos) {
    if (!c.platforms.has(p)) continue;
    pruneCombos((id, who) => String(who).startsWith(p + ":"));
  }
}
