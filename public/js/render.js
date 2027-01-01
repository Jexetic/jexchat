// Builds and removes chat rows in the DOM.
import { config } from "./config.js";
import { stv } from "./seventv.js";
import { tokenize } from "./tokenize.js";
import { cleanText, cleanName, LINK } from "./filter.js";
import { pronounsFor } from "./pronouns.js";
import { appendText, emojiSpan } from "./emoji.js";

const chat = document.getElementById("chat");
const pins = document.getElementById("pins");

// Dock mode: chat follows new messages while scrolled to the bottom, and stays put
// while you scroll back up.
if (config.dock && chat) {
  // Only the user scrolling up (wheel, keys, dragging the scrollbar, touch) stops following.
  // The page moves scrollTop up on its own too: a combo's count pops past the bottom
  // edge and shrinks back, rows shrink, old rows are trimmed. Read from scroll
  // positions alone, that looked like a scroll up once new rows landed before the
  // scroll event, and the dock stopped following.
  const box = chat.parentElement;
  let follow = true, lastTop = 0, held = false;
  const toBottom = () => { box.scrollTop = box.scrollHeight; lastTop = box.scrollTop; };
  const stop = () => { if (box.scrollTop > 0) follow = false; };
  box.addEventListener("wheel", (e) => { if (e.deltaY < 0) stop(); }, { passive: true });
  addEventListener("keydown", (e) => { if (["ArrowUp", "PageUp", "Home"].includes(e.key) || (e.key === " " && e.shiftKey)) stop(); });
  for (const t of ["pointerdown", "touchstart"]) box.addEventListener(t, () => { held = true; }, { passive: true });
  for (const t of ["pointerup", "touchend", "touchcancel"]) addEventListener(t, () => { held = false; }, { passive: true });
  box.addEventListener("scroll", () => {
    const gap = box.scrollHeight - box.scrollTop - box.clientHeight;
    const up = box.scrollTop < lastTop - 1;
    lastTop = box.scrollTop;
    if (up && held) follow = false;
    else if (!up && gap < 40) follow = true;
    // Scroll anchoring only while scrolled up: while following it would move the view
    // up when old rows are trimmed from the top.
    box.style.overflowAnchor = follow ? "none" : "";
  });
  box.style.overflowAnchor = "none";
  // The box too: a shorter window shrinks it without changing the chat's height.
  const resized = new ResizeObserver(() => { if (follow) toBottom(); });
  resized.observe(chat);
  resized.observe(box);
}
// Rows in the chat and in the pinned area.
const allRows = (sel) => [...chat.querySelectorAll(sel), ...(pins ? pins.querySelectorAll(sel) : [])];

// ---------- look ----------
document.documentElement.style.setProperty("--font-size", config.size + "px");
document.documentElement.style.setProperty("--emote-scale", String(config.emoteScale));
document.body.classList.toggle("hide-twitch-icon", !config.twitchIcon);
document.body.classList.toggle("hide-kick-icon", !config.kickIcon);
document.body.classList.toggle("hide-youtube-icon", !config.youtubeIcon);
document.body.classList.toggle("dock", config.dock);

// Fixed look (outline, fade-in: overlay.css): at most MAX_ROWS rows. With pin=
// set, events stay PIN_TIME seconds before chat can push them off (default 0 = never pinned).
// Dock mode keeps more history to scroll back through and pins nothing.
const MAX_ROWS = config.dock ? 500 : 40;
const PIN_TIME = config.pin;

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
export function notice(platform, text, isError = false) {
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
  // Streamer.bot is a bridge, not a chat: its notices say only that the overlay reached it.
  const what = platform === "Streamer.bot" ? platform : `${platform} chat`;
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
    if (!s.ever) notice(platform, `Connected to ${what} (${text.replace(/^connected to /, "")})`);
    else if (s.downShown) notice(platform, `Reconnected to ${what}`);
    s.ever = true;
    s.downShown = false;
  } else if (/^disconnected/.test(text) && !s.ever && !s.downShown && !s.timer) {
    // Never got in: say so once if it keeps failing.
    s.timer = setTimeout(() => {
      s.timer = null;
      if (s.up) return;
      s.downShown = true;
      notice(platform, `Can't reach ${what} yet. Retrying…`, true);
    }, DOWN_GRACE);
  } else if (/^disconnected/.test(text) && s.up) {
    s.up = false;
    clearTimeout(s.timer);
    s.timer = setTimeout(() => {
      if (s.up) return;
      s.downShown = true;
      notice(platform, `Disconnected from ${what}. Reconnecting…`, true);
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

// Sets a row's name colour.
export function setNameColor(row, color, fallbackName) {
  row.style.setProperty("--name-color", readable(color) || fallbackColor(fallbackName));
}

// Emote modifier effects. Static ones go on the image; moving ones go on the
// stack so a zero-width emote on top moves with it.
const MOVING = new Set(["spin", "slide", "arrive", "leave", "jam", "bounce", "shake", "rainbow"]);

// Emotes that play a one-time animation when their message appears (with jexmotes=1): name -> CSS class on the stack.
const ENTRANCES = new Map([["widepeepoHappy", "pop-in"], ["Cinema", "hands-up"], ["True", "hand-raise"]]);

// An emote that won't load becomes its name as plain text, outside the emote box, so the
// line doesn't change height. A zero-width emote that won't load just goes away.
function emoteFailed(img, name) {
  const stack = img.parentElement;
  if (img.classList.contains("zw") || !stack?.classList.contains("emote-stack")) {
    if (img.classList.contains("zw")) img.remove();
    else img.replaceWith(document.createTextNode(name));
    return;
  }
  const text = document.createTextNode(name);
  if (stack.childElementCount > 1) { stack.before(text); img.remove(); }
  else stack.replaceWith(text);
}

function emoteImg(f, { onStack = false } = {}) {
  const img = el("img", "emote");
  img.src = f.src;
  if (f.srcset) img.srcset = f.srcset;
  img.alt = f.name;
  img.decoding = "async";
  img.onerror = () => emoteFailed(img, f.name);
  for (const fx of f.effects || []) {
    if (onStack && MOVING.has(fx)) continue;
    img.classList.add("fx-" + fx);
  }
  // Emotes wider than 3:1 are shrunk as a whole (same shape) so they're no
  // wider than a 3:1 emote, and their box shrinks with them.
  if (!f.effects?.includes("wide")) {
    img.addEventListener("load", () => {
      const ar = img.naturalWidth / img.naturalHeight;
      if (ar > 3) { img.style.setProperty("--ar", ar); img.classList.add("capped"); }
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

// An emoji right before a zero-width emote (spaces between are dropped) becomes a stack
// of its own, so the zero-width emote can sit on it like on any emote.
function emojiStack(out) {
  let node = out.lastChild;
  let space = null;
  if (node?.nodeType === Node.TEXT_NODE && /^\s+$/.test(node.data)) { space = node; node = node.previousSibling; }
  if (!(node instanceof HTMLImageElement) || !node.classList.contains("emoji")) return null;
  space?.remove();
  const stack = el("span", "emote-stack emoji-stack");
  node.replaceWith(stack);
  stack.append(node);
  return stack;
}

// Renders fragments, stacking zero-width emotes on top of the emote (or emoji) before them.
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
      // A GIF shrunk to the overlay's width can end up a fraction of a pixel tall; rows must be
      // whole pixels tall (see overlay.css). clientHeight is already rounded.
      img.addEventListener("load", () => { if (img.clientHeight) img.style.height = `${img.clientHeight}px`; }, { once: true });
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
      // Sits in an emote box like any emote, so the line is the same height as an emote line.
      const box = el("span", "emote-stack");
      box.append(img);
      c.append(box, amount);
      out.append(c);
      lastStack = null;
      pendingSpace = null;
      continue;
    }
    if (f.type === "emote") {
      if (f.zw && !lastStack) lastStack = emojiStack(out);
      if (f.zw && lastStack) {
        if (pendingSpace) { pendingSpace.remove(); pendingSpace = null; }
        const over = emoteImg(f);
        over.classList.add("zw");
        lastStack.append(over);
        continue;
      }
      const stack = el("span", "emote-stack");
      for (const fx of f.effects || []) if (MOVING.has(fx)) stack.classList.add("fx-" + fx);
      const img = emoteImg(f, { onStack: true });
      const entrance = config.jexmotes && ENTRANCES.get(f.name);
      // hands-up and hand-raise are cut to fit the plain picture, so not with modifiers.
      const cut = entrance === "hands-up" || entrance === "hand-raise";
      if (entrance && !(cut && f.effects?.length)) {
        // Starts once the image is there, or a first-time download would hide it.
        stack.classList.add(entrance);
        // They draw the moving part as a second copy of the same image.
        if (cut) img.addEventListener("load", () => stack.style.setProperty("--src", `url("${img.currentSrc}")`), { once: true });
        for (const ev of ["load", "error"]) img.addEventListener(ev, () => stack.classList.add("ready"), { once: true });
      }
      stack.append(img);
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
      if (config.dock) appendLinked(out, text);
      else appendText(out, text);
      lastStack = null;
      pendingSpace = null;
    }
  }
  return out;
}

// Dock mode: links in chat text open in a new tab. Trailing punctuation stays outside the
// link ("see x.com." links x.com), and bare domains get https://.
function appendLinked(out, text) {
  let last = 0;
  for (const m of text.matchAll(LINK)) {
    const url = m[0].replace(/[.,!?;:'")\]]+$/, "");
    if (!url) continue;
    appendText(out, text.slice(last, m.index));
    const a = el("a", "link");
    a.href = /^https?:\/\//i.test(url) ? url : "https://" + url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    appendText(a, url);
    out.append(a);
    last = m.index + url.length;
  }
  if (last < text.length) appendText(out, text.slice(last));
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
  if (!key) return;
  const name = row.querySelector(":scope > .line .name, :scope > .name-line .name");
  const badges = row.querySelector(":scope > .line .badges, :scope > .name-line .badges");
  const c = stv.cosmeticsFor(key);

  if (name) {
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
  if (badges) {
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
function setText(row, span, fragments, platform, tokens = null) {
  const key = row.dataset.user;
  const personal = stv.hasPersonal(key);
  span.replaceChildren(renderFragments(tokens || tokenize(fragments, platform, key)));
  rawText.set(span, { fragments, platform, personal });
}

export function refreshUser(key) {
  allRows(`.msg[data-user="${CSS.escape(key)}"]`).forEach((row) => {
    applyCosmetics(row);
    if (!stv.hasPersonal(key)) return;
    row.querySelectorAll(".text").forEach((span) => {
      const raw = rawText.get(span);
      if (!raw || raw.personal) return;
      setText(row, span, raw.fragments, raw.platform);
      // Redrawing an older row mustn't replay its emotes' entrance.
      if (!row.classList.contains("enter")) span.querySelectorAll(".emote-stack").forEach((s) => s.classList.remove(...ENTRANCES.values()));
    });
  });
}

// ---------- rows ----------
const deletedIds = new Set(); // deletions that arrive before their message renders

// Adds a row at the bottom, with the fade-in.
function insertRow(row) {
  // First-time chatters, redeems (Highlight My Message included) and 7TV emote changes keep their highlight but scroll away like normal chat.
  if (!config.dock && PIN_TIME > 0 && ((row.classList.contains("sys") && !row.classList.contains("no-pin")) || (row.classList.contains("hl") && !row.matches(".hl-first, .hl-redeem, .hl-highlighted")))) {
    row.dataset.pinUntil = String(Date.now() + PIN_TIME * 1000);
  }
  row.classList.add("enter");
  row.addEventListener("animationend", () => row.classList.remove("enter"), { once: true });
  chat.append(row);
}

const pinned = (row) => Number(row.dataset.pinUntil || 0) > Date.now();

function trim() {
  // Oldest first, but events still inside their keep-on-screen time are skipped.
  // Only as many events as can be pinned (PIN_MAX) are spared, so a burst of
  // events can never push out the chat messages that came after it.
  let extra = chat.children.length - MAX_ROWS;
  let spared = pins ? pins.querySelectorAll(".msg:not(.out)").length : 0;
  for (const row of [...chat.children]) {
    if (extra <= 0) break;
    if (pinned(row) && !row.classList.contains("out") && spared < PIN_MAX) { spared++; continue; }
    clearTimeout(row._fade); // or a long fade= would keep every past row in memory
    row.remove();
    extra--;
  }
  queuePinCheck();
}

// ---------- keeping events on screen ----------
// Only with pin= set: subs, bits, watch streaks and other highlighted rows (not first-time chatters or redeems, Highlight My Message included) can't be pushed off the top
// until PIN_TIME has passed: once one reaches the top edge it moves into #pins,
// above the chat, and leaves when its time is up. At most PIN_MAX are pinned at once.
const PIN_MAX = 3;
let pinQueued = false;
function queuePinCheck() {
  if (!pins || pinQueued) return;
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
    }
  }
  const live = [...pins.children].filter((r) => !r.classList.contains("out"));
  for (const row of live) if (!pinned(row)) removeRow(row, true);
  const still = live.filter(pinned);
  for (let i = 0; i < still.length - PIN_MAX; i++) removeRow(still[i], true);
}
if (pins) {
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

export function platIcon(platform) {
  const img = el("img", `plat ${platform}`);
  img.src = `/img/${platform}.svg`;
  img.alt = { twitch: "Twitch", kick: "Kick", youtube: "YouTube" }[platform] || platform;
  return img;
}

export function nameLine(m, cls) {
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
 *       highlight, reply: {user, text}, note, rewardId }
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

// Twitch chat gives only the id of the reward a message was typed for. Its name comes from
// Streamer.bot (youtube.js), before or after the message, and is remembered for the next one.
const rewardTitles = new Map(); // reward id -> name
const rewardNote = (id) => (rewardTitles.has(id) ? `Redeemed ${cleanText(rewardTitles.get(id))}` : null);
export function nameReward(id, title) {
  if (!id || !title) return;
  rewardTitles.set(id, title);
  for (const row of allRows(`.msg[data-reward="${CSS.escape(id)}"]`)) {
    if (!row.querySelector(":scope > .note")) row.prepend(el("div", "note", rewardNote(id)));
  }
}

// Messages render the moment they arrive. The sender's 7TV data (paint, badge,
// personal emotes) is looked up alongside, and the row is redrawn when it lands.
export function addMessage(m) {
  stv.ensureUser(m.userKey);
  if (hooks.message) return hooks.message(m);
  if (m.id && deletedIds.has(m.id)) return;
  if (!firstSighting(m.id)) return;
  if (config.ignore.has((m.login || m.user || "").toLowerCase())) return;

  // Emote-only messages may join a combo instead of getting their own row. Highlighted ones
  // (redeems, bits, announcements…) always keep their own; first-time chatters may join.
  const tokens = tokenize(m.fragments, m.platform, m.userKey);
  const sig = config.combos && !m.action && !m.reply && (!m.highlight || m.highlight === "first") ? emoteOnly(tokens) : null;
  if (sig && joinCombo(sig, m)) return;

  const row = el("div", `msg ${m.platform}`);
  if (m.action) row.classList.add("action");
  if (m.highlight) row.classList.add("hl", "hl-" + m.highlight);
  if (m.accent) row.classList.add("accent-" + m.accent);
  row.dataset.id = m.id || "";
  row.dataset.user = m.userKey || "";
  setNameColor(row, m.color, m.user);

  if (m.rewardId) row.dataset.reward = m.rewardId;
  const note = m.note || rewardNote(m.rewardId);
  if (note) row.append(el("div", "note", note));
  if (m.reply) {
    const r = el("div", "reply");
    r.append(el("span", "reply-arrow", "↪ "), el("span", "reply-user", "@" + cleanName(m.reply.user)), emojiSpan("", " " + cleanText(m.reply.text || "")));
    row.append(r);
  }

  const line = el("div", "line");
  const head = nameLine(m, "meta");
  line.append(...head.childNodes);
  line.append(el("span", "sep", m.action ? " " : ": "));
  const text = el("span", "text");
  setText(row, text, m.fragments, m.platform, tokens);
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
    c.label = el("span", "combo-label");
    c.row.append(em, c.count, c.label);
    c.firstRow.replaceWith(c.row);
    for (const old of combos) if (!old.row.isConnected) combos.delete(old); // faded or scrolled away
    combos.add(c);
  }
  drawCombo(c);
  return true;
}

function drawCombo(c) {
  const n = c.members.size; // 1 = the others were deleted: just the emote
  c.count.textContent = n > 1 ? "×" + n : "";
  c.label.textContent = n > 1 ? "combo" : "";
  c.count.classList.remove("bump");
  void c.count.offsetWidth; // restart the pop animation
  c.count.classList.add("bump");
  scheduleFade(c.row);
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
 * A system notice, optionally followed by the user's own message. `typed` is text the user
 * typed that belongs on the notice's own line (Kick redeems and gifts).
 */
export function addSystem(n) {
  stv.ensureUser(n.userKey);
  if (hooks.system) return hooks.system(n);
  if (!firstSighting(n.id)) return;
  const row = el("div", `msg sys ${n.platform} kind-${n.kind || "notice"}${n.noPin ? " no-pin" : ""}`);
  row.dataset.id = n.id || "";
  row.dataset.user = n.userKey || "";
  setNameColor(row, n.color, n.user || n.text);
  if (n.tint) row.style.setProperty("--accent", n.tint); // e.g. a Super Chat's own colour

  const top = el("div", "sys-text");
  if (n.icon) {
    // Its own logo in place of the platform logo and event icon (7TV emote changes).
    const img = el("img", "plat sys-logo");
    img.src = n.icon;
    img.alt = "";
    top.append(img);
  } else {
    top.append(platIcon(n.platform));
    top.append(emojiSpan("sys-icon", ICONS[n.kind] || "★"));
  }
  appendText(top, cleanText(n.text));
  if (n.topFragments) top.append(renderFragments(n.topFragments));
  if (n.typed) {
    const text = el("span", "text");
    setText(row, text, n.typed, n.platform);
    top.append(text);
  }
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

export const ICONS = {
  sub: "★", resub: "★", subgift: "🎁", submysterygift: "🎁", giftpaidupgrade: "★",
  anongiftpaidupgrade: "★", primepaidupgrade: "★", raid: "⚑", host: "⚑",
  viewermilestone: "🔥", announcement: "📣", bitsbadgetier: "◆", kicks: "◆",
  redeem: "✦", communitypayforward: "🎁", standardpayforward: "🎁",
  superchat: "$", member: "★",
};

// Deletes, bans and clears vanish at once; only messages hidden by the "hide after" timer fade out.
export function removeRow(row, expired = false) {
  if (!row.isConnected || row.classList.contains("out")) return;
  row.classList.add("out");
  if (expired) row.classList.add("expire");
  if (!expired) row.remove();
  else setTimeout(() => row.remove(), 650); // the fade in overlay.css lasts 600ms
}
export function removeById(id) {
  if (!id) return;
  if (hooks.removeById) return hooks.removeById(id);
  deletedIds.add(id);
  if (deletedIds.size > 500) deletedIds.delete(deletedIds.values().next().value);
  const q = CSS.escape(id);
  allRows(`.msg[data-id="${q}"]`).forEach((r) => removeRow(r));
  pruneCombos((mid) => mid === id);
}
export function removeByUser(key) {
  if (hooks.removeByUser) return hooks.removeByUser(key);
  const q = CSS.escape(key);
  allRows(`.msg[data-user="${q}"]:not(.sys)`).forEach((r) => removeRow(r));
  // Their sub or other event stays, without the message they typed with it.
  allRows(`.msg.sys[data-user="${q}"] > .name-line, .msg.sys[data-user="${q}"] > .sys-text > .text`).forEach((line) => line.remove());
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
