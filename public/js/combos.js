// Entry point for combos.html: when enough people send the same emote within a set
// time, it shows as a chat-style combo row. Only the combo that grew last is on screen; the others
// keep counting until they run out. Unlike chat's own combos, other messages can come
// in between, and the emote can be part of a longer message.
import { config, combos } from "./config.js";
import { hooks, el, renderFragments, removeRow } from "./render.js";
import { stv } from "./seventv.js";
import { tokenize, emoteGroups } from "./tokenize.js";
import { connectTwitch } from "./twitch.js";
import { connectKick } from "./kick.js";
import { connectYouTube } from "./youtube.js";
import { connectYouTubeLegacy } from "./youtube-legacy.js";
import { loadThirdPartyGlobal } from "./thirdparty.js";

const box = document.getElementById("combos");
const WITHIN = combos.within * 1000;

// Emote (with any zero-width emotes on it) -> { members: Map of member -> { who, id, time }, last, row, count, timer, updated }.
// A member is a person, or with `repeats` a message, so the same person can count again.
// Both maps are kept oldest first, so what has run out of time is always at the front.
const emotes = new Map();
let updates = 0; // orders combos by when they last grew

function add(stack, member, who, id) {
  const now = Date.now();
  for (const [k, c] of emotes) { // let go of emotes nobody is sending any more
    if (c.row || now - c.last < WITHIN) break;
    emotes.delete(k);
  }

  const key = stack.map((f) => f.src).join("|");
  const c = emotes.get(key) || { members: new Map(), row: null };
  if (c.row) {
    if (c.members.has(member)) return;
    c.members.set(member, { who, id, time: now });
    return draw(c, key);
  }
  c.last = now;
  emotes.delete(key);
  emotes.set(key, c);
  c.members.delete(member);
  c.members.set(member, { who, id, time: now });
  for (const [k, m] of c.members) {
    if (now - m.time < WITHIN) break;
    c.members.delete(k);
  }
  if (c.members.size >= combos.count) {
    c.row = el("div", "msg combo");
    const em = el("span", "combo-emote");
    em.append(renderFragments(stack));
    c.count = el("span", "combo-count");
    c.row.append(em, c.count, el("span", "combo-label", "combo"));
    draw(c, key);
  } else if (c.members.size === 2) {
    renderFragments(stack); // load the image ahead, so the row doesn't appear without it
  }
}

// Puts a combo on screen in place of the one there. It fades in only when nothing was showing.
function display(c) {
  if (c.row.isConnected) return;
  c.row.classList.toggle("enter", !box.childElementCount);
  box.replaceChildren(c.row);
}

function draw(c, key) {
  c.updated = ++updates;
  display(c);
  c.count.textContent = "×" + c.members.size;
  c.count.classList.remove("bump");
  void c.count.offsetWidth; // restart the pop animation
  c.count.classList.add("bump");
  clearTimeout(c.timer);
  c.timer = setTimeout(() => { removeRow(c.row, true); emotes.delete(key); }, combos.stay * 1000);
}

// Deleted messages, timeouts and bans no longer count; a combo left with too few goes
// away, and the one that grew last before it takes its place.
function drop(test) {
  for (const c of emotes.values()) {
    const before = c.members.size;
    for (const [k, m] of c.members) if (test(m.who, m.id)) c.members.delete(k);
    if (!c.row || c.members.size === before) continue;
    if (c.members.size >= combos.count) { c.count.textContent = "×" + c.members.size; continue; }
    clearTimeout(c.timer);
    removeRow(c.row);
    c.row = null;
  }
  if (box.childElementCount) return;
  const live = [...emotes.values()].filter((c) => c.row);
  if (live.length) display(live.reduce((a, b) => (b.updated > a.updated ? b : a)));
}

const seen = new Set(); // a message can arrive twice (Kick reconnects, Twitch shared chat)
function show(m) {
  if (!m.fragments?.length) return;
  if (m.id) {
    if (seen.has(m.id)) return;
    seen.add(m.id);
    if (seen.size > 2000) seen.delete(seen.values().next().value);
  }
  if (config.ignore.has((m.login || m.user || "").toLowerCase())) return;
  const who = m.userKey || m.user;
  const member = combos.repeats ? m.id || Symbol() : who;
  for (const stack of emoteGroups(tokenize(m.fragments, m.platform, m.userKey))) add(stack, member, who, m.id);
}

hooks.message = show;
hooks.system = show; // the message sent with a sub, resub or watch streak
hooks.status = () => {}; // connection notices go to the console only
hooks.removeById = (id) => drop((_, mid) => mid === id);
hooks.removeByUser = (key) => drop((who) => who === key);
hooks.clearPlatform = (p) => drop((who) => String(who).startsWith(p + ":"));

stv.loadGlobal();
loadThirdPartyGlobal();

if (config.demo) {
  const { startComboDemo } = await import("./demo.js");
  startComboDemo(combos);
} else {
  if (config.twitch) connectTwitch(config.twitch);
  if (config.kick || config.kickChatroom) connectKick();
  if (config.ytLegacy) connectYouTubeLegacy(config.ytLegacy);
  else if (config.youtube) connectYouTube(config.youtube);
}
