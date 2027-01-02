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
import { loadTwitchBadges } from "./twitch-badges.js";
import { loadThirdPartyGlobal } from "./thirdparty.js";

const stage = document.getElementById("alerts");
document.body.classList.add("alerts-" + alerts.position, "theme-" + alerts.theme);

// The chosen Google font. The older css endpoint sends whichever of these weights the font has,
// where css2 refuses the whole request if one is missing. An unknown name leaves Roboto.
if (alerts.font) {
  const family = JSON.stringify(alerts.font);
  const link = el("link");
  link.rel = "stylesheet";
  link.href = `https://fonts.googleapis.com/css?family=${encodeURIComponent(alerts.font)}:300,400,700&display=swap`;
  // Fetch the files now, so the first alert doesn't start in Roboto.
  link.onload = () => { for (const weight of [500, 700]) document.fonts.load(`${weight} 20px ${family}`); };
  document.head.append(link);
  stage.style.fontFamily = `${family}, Roboto, sans-serif`;
}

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
const SYSTEM_ICONS = { ...ICONS, charitydonation: "♥\uFE0E", follow: "♥\uFE0E",
  pollstart: "📊", pollend: "📊", predictioncreated: "🔮", predictionlocked: "🔮", predictioncompleted: "🔮", predictioncanceled: "🔮" };
// One ending in U+FE0E stays a plain white symbol, like the sub star, instead of a colour emoji image.
const iconBlock = (icon) => (icon?.endsWith("\uFE0E") ? el("span", "alert-icon", icon) : emojiSpan("alert-icon", icon || "★"));

// The type each event counts as, for its on/off option and its image (img…). Other events never show.
const ALERT_TYPES = {
  sub: "sub", resub: "sub", giftpaidupgrade: "sub", anongiftpaidupgrade: "sub", primepaidupgrade: "sub", member: "sub",
  subgift: "gift", anonsubgift: "gift", submysterygift: "gift", communitypayforward: "gift", standardpayforward: "gift",
  raid: "raid", bits: "bits", bitsbadgetier: "bits", kicks: "bits", superchat: "bits",
  viewermilestone: "streak", announcement: "announcement", charitydonation: "charity",
  follow: "follow", pollstart: "poll", pollend: "poll",
  predictioncreated: "prediction", predictionlocked: "prediction", predictioncompleted: "prediction", predictioncanceled: "prediction",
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
  // The no-box theme hides the name before the message, so these headlines name the sender, as the other events' do.
  if (alerts.theme === "nobox") {
    const name = el("bdi", "", cleanName(m.user)), note = el("div", "note");
    note.append(...(m.highlight === "bits" ? [name, ` cheered ${m.bits} bits`] : ["Announcement from ", name]));
    row.append(note);
  } else if (m.note) row.append(el("div", "note", m.note));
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
  if (n.detail) row.append(emojiSpan("alert-detail", cleanText(n.detail))); // a poll's choices, a prediction's points…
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
  // Streamer.bot: YouTube events, and new followers, polls and predictions of the channels in the URL.
  const youtube = !!config.youtube;
  const follows = !alerts.on("follow") ? [] : [config.twitch && "Twitch", (config.kick || config.kickChatroom) && "Kick"].filter(Boolean);
  const polls = !alerts.on("poll") ? [] : [config.twitch && "Twitch", youtube && "YouTube"].filter(Boolean);
  const predictions = alerts.on("prediction") && !!config.twitch;
  if (youtube || follows.length || polls.length || predictions) {
    connectYouTube(config.streamerbot || "127.0.0.1:8080", { youtube, follows, polls, predictions });
  }
}
