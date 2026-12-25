// Entry point for alerts.html: the events the chat overlay can pin (subs, gifts, raids, bits,
// announcements, watch streaks…), drawn the same way, but shown one at a time across
// the full width, each for a set time, with the rest waiting in a queue. Plain chat is skipped, and so is
// every type of alert the URL doesn't turn on.
import { config, alerts } from "./config.js";
import { hooks, el, renderFragments, applyCosmetics, setNameColor, nameLine, platIcon, ICONS } from "./render.js";
import { stv, onUserChange } from "./seventv.js";
import { tokenize } from "./tokenize.js";
import { cleanText, cleanName } from "./filter.js";
import { appendText, emojiSpan } from "./emoji.js";
import { connectTwitch } from "./twitch.js";
import { connectKick } from "./kick.js";
import { connectYouTube } from "./youtube.js";
import { connectYouTubeLegacy } from "./youtube-legacy.js";
import { loadTwitchBadges } from "./twitch-badges.js";
import { loadThirdPartyGlobal } from "./thirdparty.js";

const stage = document.getElementById("alerts");
document.body.classList.add("alerts-" + alerts.position);

// ---------- building alerts (the same rows the chat overlay draws) ----------
const rawText = new WeakMap(); // text span -> { fragments, platform, personal }
function textSpan(row, fragments, platform) {
  const span = el("span", "text");
  const key = row.dataset.user;
  span.replaceChildren(renderFragments(tokenize(fragments, platform, key)));
  rawText.set(span, { fragments, platform, personal: stv.hasPersonal(key) });
  return span;
}

// The event's icon, in the coloured block at the left of the box.
const MESSAGE_ICONS = { bits: ICONS.kicks, announcement: ICONS.announcement };
const SYSTEM_ICONS = { ...ICONS, charitydonation: "♥\uFE0E", follow: "♥\uFE0E" };
// One ending in U+FE0E stays a plain white symbol, like the sub star, instead of a colour emoji image.
const iconBlock = (icon) => (icon?.endsWith("\uFE0E") ? el("span", "alert-icon", icon) : emojiSpan("alert-icon", icon || "★"));

// The type each event counts as, for its on/off option and its image (img…). Other events never show.
const ALERT_TYPES = {
  sub: "sub", resub: "sub", giftpaidupgrade: "sub", anongiftpaidupgrade: "sub", primepaidupgrade: "sub", member: "sub",
  subgift: "gift", anonsubgift: "gift", submysterygift: "gift", communitypayforward: "gift", standardpayforward: "gift",
  raid: "raid", bits: "bits", bitsbadgetier: "bits", kicks: "bits", superchat: "bits",
  viewermilestone: "streak", announcement: "announcement", charitydonation: "charity",
  follow: "follow",
};
// Fetch the images now, so the first alert of each type doesn't wait for its own. A GIF that
// plays once only plays again from a new address, so each alert gets its own blob: URL. Hosts
// that don't allow fetching (no CORS) get the plain link, where such a GIF stays on its last frame.
const blobs = new Map(); // link -> Blob
for (const src of new Set(Object.values(ALERT_TYPES).filter(alerts.on).map(alerts.image))) {
  if (!src) continue;
  fetch(src).then(async (r) => { if (r.ok) blobs.set(src, await r.blob()); }).catch(() => { new Image().src = src; });
}

// The image for an alert, or null. A link that doesn't load leaves just the box.
function alertImage(row) {
  const src = alerts.image(ALERT_TYPES[row.dataset.kind]);
  if (!src) return null;
  const img = el("img", "alert-image enter");
  img.alt = "";
  img.onerror = () => img.remove();
  img.onload = () => URL.revokeObjectURL(img.src); // does nothing for a plain link
  img.src = blobs.has(src) ? URL.createObjectURL(blobs.get(src)) : src;
  return img;
}

// Sounds are fetched ahead the same way, and play from a blob: URL or the plain link. The setup
// page's preview is silent (its Play buttons play them).
const soundUrls = new Map(); // link -> blob: URL
if (!config.demo) for (const src of new Set(Object.values(ALERT_TYPES).filter(alerts.on).map(alerts.sound))) {
  if (!src) continue;
  fetch(src).then(async (r) => { if (r.ok) soundUrls.set(src, URL.createObjectURL(await r.blob())); }).catch(() => {});
}
let sound = null; // the one playing; it can outlast its alert, but not run into the next one
function playSound(row) {
  sound?.pause();
  const type = ALERT_TYPES[row.dataset.kind];
  const src = alerts.sound(type);
  sound = src && !config.demo ? new Audio(soundUrls.get(src) || src) : null;
  if (!sound) return;
  sound.volume = alerts.volume(type);
  sound.play().catch((e) => console.warn("[alerts] couldn't play", src, e));
}

// Bits and announcements.
function messageRow(m) {
  const row = el("div", `msg ${m.platform} hl hl-${m.highlight}`);
  row.dataset.kind = m.highlight;
  row.append(iconBlock(MESSAGE_ICONS[m.highlight]));
  if (m.action) row.classList.add("action");
  if (m.accent) row.classList.add("accent-" + m.accent);
  row.dataset.id = m.id || "";
  row.dataset.user = m.userKey || "";
  setNameColor(row, m.color, m.user);
  if (m.note) row.append(el("div", "note", m.note));
  if (m.reply) {
    const r = el("div", "reply");
    r.append(el("span", "reply-arrow", "↪ "), el("span", "reply-user", "@" + cleanName(m.reply.user)), emojiSpan("", " " + cleanText(m.reply.text || "")));
    row.append(r);
  }
  const line = el("div", "line");
  line.append(...nameLine(m, "meta").childNodes);
  line.append(el("span", "sep", m.action ? " " : ": "));
  line.append(textSpan(row, m.fragments, m.platform));
  row.append(line);
  applyCosmetics(row);
  return row;
}

// Subs, gifts, raids, watch streaks and other events, with the user's message if they sent one.
function systemRow(n) {
  const row = el("div", `msg sys ${n.platform} kind-${n.kind || "notice"}`);
  row.dataset.id = n.id || "";
  row.dataset.user = n.userKey || "";
  setNameColor(row, n.color, n.user || n.text);
  if (n.tint) row.style.setProperty("--accent", n.tint);
  row.dataset.kind = n.kind || "";
  row.append(iconBlock(SYSTEM_ICONS[n.kind]));
  const top = el("div", "sys-text");
  top.append(platIcon(n.platform));
  appendText(top, cleanText(n.text));
  if (n.topFragments) top.append(renderFragments(n.topFragments));
  if (n.typed) top.append(textSpan(row, n.typed, n.platform));
  row.append(top);
  if (n.fragments?.some((f) => f.type === "emote" || f.text.trim())) {
    const line = el("div", "name-line");
    line.append(...nameLine(n, "meta").childNodes);
    line.append(el("span", "sep", ": "), textSpan(row, n.fragments, n.platform));
    row.append(line);
  }
  applyCosmetics(row);
  return row;
}

// ---------- the queue ----------
const queue = [];
let showing = null;
let timer = null;

function next() {
  showing = queue.shift() || null;
  if (!showing) return;
  const row = showing;
  row.classList.add("enter");
  const image = alertImage(row);
  stage.classList.toggle("with-image", !!image);
  if (image) stage.append(image);
  stage.append(row);
  playSound(row);
  timer = setTimeout(() => {
    for (const e of stage.children) e.classList.add("out", "expire"); // the 600ms fade in overlay.css
    timer = setTimeout(() => { stage.replaceChildren(); next(); }, 650);
  }, alerts.time * 1000);
}
function enqueue(row) {
  queue.push(row);
  if (!showing) next();
}

// Deleted messages, timeouts, bans and clears take their alerts away, as in chat.
function drop(test) {
  for (let i = queue.length - 1; i >= 0; i--) if (test(queue[i])) queue.splice(i, 1);
  if (showing && test(showing)) {
    clearTimeout(timer);
    sound?.pause();
    stage.replaceChildren();
    next();
  }
}

const seen = new Set(); // an event can arrive twice (Kick reconnects, Twitch shared chat)
function firstSighting(id) {
  if (!id) return true;
  if (seen.has(id)) return false;
  seen.add(id);
  if (seen.size > 2000) seen.delete(seen.values().next().value);
  return true;
}

hooks.message = (m) => {
  // Only what the chat overlay can pin (first-time chatters and redeems stay in chat), of the types turned on.
  if (!m.highlight || ["first", "redeem", "highlighted"].includes(m.highlight)) return;
  if (!alerts.on(ALERT_TYPES[m.highlight])) return;
  if (m.highlight === "bits" && m.bits < alerts.minBits) return;
  if (config.ignore.has((m.login || m.user || "").toLowerCase())) return;
  if (!firstSighting(m.id)) return;
  enqueue(messageRow(m));
};
hooks.system = (n) => {
  if (n.noPin || !alerts.on(ALERT_TYPES[n.kind]) || !firstSighting(n.id)) return;
  if (n.kind === "kicks" && n.kicks < alerts.minKicks) return;
  enqueue(systemRow(n));
};
hooks.status = () => {}; // connection notices go to the console only
hooks.removeById = (id) => drop((r) => r.dataset.id === id);
hooks.removeByUser = (key) => {
  drop((r) => r.dataset.user === key && !r.classList.contains("sys"));
  // Their sub or other event stays, without the message they typed with it.
  for (const r of [showing, ...queue]) if (r?.dataset.user === key) r.querySelector(".name-line, .sys-text > .text")?.remove();
};
hooks.clearPlatform = (p) => drop((r) => r.classList.contains(p));

// A user's 7TV paint, badge or personal emotes can land after their alert was built.
onUserChange((key) => {
  for (const row of [showing, ...queue]) {
    if (!row || row.dataset.user !== key) continue;
    applyCosmetics(row);
    if (!stv.hasPersonal(key)) continue;
    for (const span of row.querySelectorAll(".text")) {
      const raw = rawText.get(span);
      if (raw && !raw.personal) span.replaceWith(textSpan(row, raw.fragments, raw.platform));
    }
  }
});

stv.loadGlobal();
loadThirdPartyGlobal();

if (config.demo) {
  // Badge images for the sample events, but don't hold the preview up for long.
  await Promise.race([loadTwitchBadges(""), new Promise((r) => setTimeout(r, 3000))]);
  const { startAlertDemo } = await import("./demo.js");
  startAlertDemo(alerts);
} else {
  if (config.twitch) connectTwitch(config.twitch);
  if (config.kick || config.kickChatroom) connectKick();
  if (config.ytLegacy) connectYouTubeLegacy(config.ytLegacy);
  // Streamer.bot: YouTube events (unless ytlegacy has them), and new followers of the channels in the URL.
  const youtube = !!config.youtube && !config.ytLegacy;
  const follows = !alerts.on("follow") ? [] : [config.twitch && "Twitch", (config.kick || config.kickChatroom) && "Kick"].filter(Boolean);
  if (youtube || follows.length) connectYouTube(config.streamerbot || "127.0.0.1:8080", { youtube, follows });
}
