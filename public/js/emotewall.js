// Entry point for emotewall.html: the same Twitch, Kick and YouTube connections as the chat
// overlay, but each emote sent in chat floats across the screen instead.
import { config, wall } from "./config.js";
import { hooks, renderFragments } from "./render.js";
import { stv } from "./seventv.js";
import { tokenize } from "./tokenize.js";
import { connectTwitch } from "./twitch.js";
import { connectKick } from "./kick.js";
import { connectYouTube } from "./youtube.js";
import { connectYouTubeLegacy } from "./youtube-legacy.js";
import { loadTwitchBadges } from "./twitch-badges.js";
import { loadThirdPartyGlobal } from "./thirdparty.js";

const box = document.getElementById("wall");
box.style.setProperty("--emote-h", wall.emoteSize + "px");
document.body.classList.toggle("nosway", !wall.sway);

// Emotes in a message, each with any zero-width emotes stacked on it.
function emoteGroups(fragments, platform, userKey) {
  const groups = [];
  let last = null;
  for (const f of tokenize(fragments, platform, userKey)) {
    if (f.type === "emote") {
      if (f.zw && last) { last.push(f); continue; }
      last = [f]; // a zero-width emote with nothing under it floats on its own
      groups.push(last);
    } else if (f.type !== "text" || f.text.trim()) {
      last = null;
    }
  }
  return groups;
}

const rand = (a, b) => a + Math.random() * (b - a);

function launch(group, id, userKey, delay) {
  if (box.childElementCount >= wall.maxEmotes) return;
  const node = document.createElement("div");
  node.className = "floater";
  node.dataset.id = id || "";
  node.dataset.user = userKey || "";
  const sway = document.createElement("span");
  sway.className = "sway";
  sway.style.setProperty("--sway-ms", Math.round(rand(1800, 3600)) + "ms");
  sway.style.animationDelay = `-${Math.round(rand(0, 3600))}ms`;
  sway.append(renderFragments(group));
  node.append(sway);
  node.style.visibility = "hidden";
  box.append(node);

  const W = innerWidth, H = innerHeight;
  const dir = wall.direction === "random" ? ["up", "down", "left", "right"][Math.floor(Math.random() * 4)] : wall.direction;
  if (dir === "left" || dir === "right") node.classList.add("across");
  // Measured once the image has a size; until then assume a square emote.
  const size = () => ({ w: node.offsetWidth || wall.emoteSize, h: node.offsetHeight || wall.emoteSize });
  const start = () => {
    const { w, h } = size();
    let from, to;
    if (dir === "up" || dir === "down") {
      const x = rand(0, Math.max(0, W - w));
      const top = -h - wall.emoteSize * 0.5, bottom = H + wall.emoteSize * 0.5;
      [from, to] = dir === "up" ? [[x, bottom], [x, top]] : [[x, top], [x, bottom]];
    } else {
      const y = rand(0, Math.max(0, H - h));
      const left = -w - wall.emoteSize * 0.5, right = W + wall.emoteSize * 0.5;
      [from, to] = dir === "left" ? [[right, y], [left, y]] : [[left, y], [right, y]];
    }
    node.style.visibility = "";
    const ms = wall.speed * 1000 * rand(0.85, 1.15);
    const anim = node.animate(
      [
        { transform: `translate(${from[0]}px, ${from[1]}px)`, opacity: 0 },
        { opacity: 1, offset: 0.08 },
        { opacity: 1, offset: 0.92 },
        { transform: `translate(${to[0]}px, ${to[1]}px)`, opacity: 0 },
      ],
      { duration: ms, easing: "linear", fill: "both" }
    );
    anim.onfinish = () => node.remove();
  };
  const img = node.querySelector("img");
  let started = false;
  const go = () => { if (!started) { started = true; setTimeout(start, delay); } };
  if (img && !img.complete) {
    img.addEventListener("load", go, { once: true });
    img.addEventListener("error", go, { once: true });
    setTimeout(go, 1500); // don't hold an emote back for a slow image
  } else go();
}

const seen = new Set(); // a message can arrive twice (Kick reconnects, Twitch shared chat)
function show(fragments, platform, userKey, id, login) {
  if (!fragments?.length) return;
  if (id) {
    if (seen.has(id)) return;
    seen.add(id);
    if (seen.size > 2000) seen.delete(seen.values().next().value);
  }
  if (config.ignore.has((login || "").toLowerCase())) return;
  const groups = emoteGroups(fragments, platform, userKey).slice(0, wall.perMsg);
  groups.forEach((g, i) => launch(g, id, userKey, i * 180));
}

hooks.message = (m) => show(m.fragments, m.platform, m.userKey, m.id, m.login || m.user);
hooks.system = (n) => { if (wall.system) show(n.fragments, n.platform, n.userKey, n.id, n.user); };
hooks.status = () => {};
const drop = (sel) => box.querySelectorAll(sel).forEach((n) => n.remove());
hooks.removeById = (id) => drop(`.floater[data-id="${CSS.escape(id)}"]`);
hooks.removeByUser = (key) => drop(`.floater[data-user="${CSS.escape(key)}"]`);
hooks.clearPlatform = (p) => drop(`.floater[data-user^="${CSS.escape(p)}:"]`);

stv.loadGlobal();
loadThirdPartyGlobal();

if (config.demo) {
  // Badge images for the sample chat, but don't hold the preview up for long.
  await Promise.race([loadTwitchBadges(""), new Promise((r) => setTimeout(r, 3000))]);
  const { startDemo } = await import("./demo.js");
  startDemo();
} else {
  if (config.twitch) connectTwitch(config.twitch);
  if (config.kick || config.kickChatroom) connectKick();
  if (config.ytLegacy) connectYouTubeLegacy(config.ytLegacy);
  else if (config.youtube) connectYouTube(config.youtube);
}
