// Entry point for combos.html: when enough different people send the same emote within a set
// time, it shows as a chat-style combo row. Unlike chat's own combos, other messages can come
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

// Emote (with any zero-width emotes on it) -> { members: Map of who -> { id, time }, last, row, count, timer }.
// Both maps are kept oldest first, so what has run out of time is always at the front.
const emotes = new Map();

function add(stack, who, id) {
  const now = Date.now();
  for (const [k, c] of emotes) { // let go of emotes nobody is sending any more
    if (c.row || now - c.last < WITHIN) break;
    emotes.delete(k);
  }

  const key = stack.map((f) => f.src).join("|");
  const c = emotes.get(key) || { members: new Map(), row: null };
  if (c.row) {
    if (c.members.has(who)) return; // each person counts once, as in chat
    c.members.set(who, { id, time: now });
    return draw(c, key);
  }
  c.last = now;
  emotes.delete(key);
  emotes.set(key, c);
  c.members.delete(who);
  c.members.set(who, { id, time: now });
  for (const [w, m] of c.members) {
    if (now - m.time < WITHIN) break;
    c.members.delete(w);
  }
  if (c.members.size >= combos.count) {
    c.row = el("div", "msg combo enter");
    const em = el("span", "combo-emote");
    em.append(renderFragments(stack));
    c.count = el("span", "combo-count");
    c.row.append(em, c.count, el("span", "combo-label", "combo"));
    box.append(c.row);
    draw(c, key);
  } else if (c.members.size === 2) {
    renderFragments(stack); // load the image ahead, so the row doesn't appear without it
  }
}

function draw(c, key) {
  c.count.textContent = "×" + c.members.size;
  c.count.classList.remove("bump");
  void c.count.offsetWidth; // restart the pop animation
  c.count.classList.add("bump");
  clearTimeout(c.timer);
  c.timer = setTimeout(() => { removeRow(c.row, true); emotes.delete(key); }, combos.stay * 1000);
}

// Deleted messages, timeouts and bans no longer count; a combo left with too few people goes away.
function drop(test) {
  for (const c of emotes.values()) {
    const before = c.members.size;
    for (const [who, m] of c.members) if (test(who, m.id)) c.members.delete(who);
    if (!c.row || c.members.size === before) continue;
    if (c.members.size >= combos.count) { c.count.textContent = "×" + c.members.size; continue; }
    clearTimeout(c.timer);
    removeRow(c.row);
    c.row = null;
  }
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
  for (const stack of emoteGroups(tokenize(m.fragments, m.platform, m.userKey))) add(stack, m.userKey || m.user, m.id);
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
