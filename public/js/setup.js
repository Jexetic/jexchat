// Setup page: builds the overlay URL and drives the live preview.
import { DEFAULTS } from "./config.js";
const $ = (id) => document.getElementById(id);

const TEXT = ["twitch", "kick", "kickchatroom", "kickchannel", "kickuser", "ignore", "censorwords"];
// Defaults come from the overlay's own config, so the two always agree.
const pickDefaults = (keys) => Object.fromEntries(keys.map((k) => [k, DEFAULTS[k]]));
const NUM = pickDefaults(["size", "emotescale", "outline", "max", "fade", "pintime", "gifheight", "animspeed"]);
const SELECT = pickDefaults(["animin"]);
const BOOL = pickDefaults([
  "twitchicon", "kickicon", "badges", "bg", "shadow", "replies", "status",
  "7tv", "personal", "paints", "7tvbadges", "bttv", "ffz", "modifiers", "extbadges",
  "system", "shared", "hidecmds", "combo", "dedupe", "gifs", "redeems", "hidelinks", "censor",
  "smooth", "combobump", "pronouns", "twemoji", "subgradient", "vipgradient", "modgradient",
]);
const LOOK = ["size", "emotescale", "outline", "shadow", "bg", "twitchicon", "kickicon", "badges", "bg", "replies", "7tv", "personal", "paints", "7tvbadges", "bttv", "ffz", "modifiers", "extbadges", "system", "hidecmds", "combo", "dedupe", "gifs", "redeems", "hidelinks", "censor", "censorwords", "gifheight", "pintime", "fade", "animin", "animspeed", "smooth", "combobump", "pronouns", "twemoji", "subgradient", "vipgradient", "modgradient"];

const STORE = "jexchat-setup";

function read() {
  const p = new URLSearchParams();
  for (const k of TEXT) {
    if (!$(k)) continue; // a field missing from a stale cached page must not break the generator
    const v = $(k).value.trim().replace(/^.*(twitch\.tv|kick\.com)\//i, "").replace(/\/.*$/, "");
    if (v) p.set(k, k === "ignore" || k === "censorwords" ? $(k).value.replace(/\s+/g, "") : (k === "twitch" || k === "kick") ? v.toLowerCase() : v);
  }
  for (const [k, def] of Object.entries(NUM)) {
    if (!$(k)) continue;
    const v = k === "emotescale" ? Math.round(parseFloat($(k).value) * 100) / 100 : parseInt($(k).value, 10);
    if (Number.isFinite(v) && v !== def) p.set(k, String(v));
  }
  for (const [k, def] of Object.entries(SELECT)) {
    if (!$(k)) continue;
    if ($(k).value !== def) p.set(k, $(k).value);
  }
  for (const [k, def] of Object.entries(BOOL)) {
    if (!$(k)) continue;
    const v = $(k).checked;
    if (v !== def) p.set(k, v ? "1" : "0");
  }
  return p;
}

let previewTimer = null;
let lastPreview = "";
function update() {
  const p = read();
  const base = new URL("overlay.html", location.href).href;
  const hasChannel = p.has("twitch") || p.has("kick") || p.has("kickchatroom");
  $("url").value = hasChannel ? `${base}?${p.toString().replace(/%2C/gi, ",")}` : "";

  const look = new URLSearchParams({ demo: "1" });
  for (const k of LOOK) if (p.has(k)) look.set(k, p.get(k));
  const src = `overlay.html?${look}`;
  if (src !== lastPreview) {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => { $("preview").src = src; lastPreview = src; }, 300);
  }
}

function apply(saved) {
  for (const k of TEXT) if ($(k)) $(k).value = saved.get(k) || "";
  for (const [k, def] of Object.entries(NUM)) if ($(k)) $(k).value = saved.get(k) ?? def;
  for (const [k, def] of Object.entries(SELECT)) if ($(k)) $(k).value = saved.get(k) ?? def;
  for (const [k, def] of Object.entries(BOOL)) if ($(k)) $(k).checked = saved.has(k) ? saved.get(k) === "1" : def;
}

// The form always starts from the defaults: nothing is remembered between visits.
function reset() {
  apply(new URLSearchParams());
  $("load").value = "";
}

try { localStorage.removeItem(STORE); } catch { /* private mode */ } // clear what older versions saved
reset();
// Coming back with the Back button can restore the old page from cache; reset that too.
addEventListener("pageshow", (e) => { if (e.persisted) { reset(); update(); } });
document.querySelectorAll("input:not(#load), select").forEach((i) => i.addEventListener("input", update));
$("loadbtn").onclick = () => {
  const raw = $("load").value.trim();
  if (!raw) return;
  try {
    apply(new URL(raw, location.href).searchParams);
    $("load").value = "";
    update();
  } catch {
    $("load").value = "That doesn't look like a URL";
  }
};
$("copy").onclick = async () => {
  const v = $("url").value;
  if (!v) return;
  try { await navigator.clipboard.writeText(v); } catch { $("url").select(); document.execCommand("copy"); }
  $("copy").textContent = "Copied";
  setTimeout(() => ($("copy").textContent = "Copy"), 1200);
};
$("open").onclick = () => $("url").value && window.open($("url").value, "_blank");
update();
