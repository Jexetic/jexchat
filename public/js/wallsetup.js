// Emote wall setup page (/create/emotewall): builds the /emotewall URL and drives the preview.
import { DEFAULTS, WALL_DEFAULTS } from "./config.js";
const $ = (id) => document.getElementById(id);

const TEXT = ["twitch", "kick", "kickchatroom", "kickchannel", "kickuser", "ignore"];
const SHARED = Object.fromEntries(["7tv", "personal", "bttv", "ffz", "modifiers", "system"].map((k) => [k, DEFAULTS[k]]));
const ALL = { ...SHARED, ...WALL_DEFAULTS };
const CHANNEL = new Set(["twitch", "kick", "kickchatroom", "kickchannel", "kickuser"]);

function read() {
  const p = new URLSearchParams();
  for (const k of TEXT) {
    if (!$(k)) continue;
    const raw = $(k).value;
    const v = raw.trim().replace(/^.*(twitch\.tv|kick\.com)\//i, "").replace(/\/.*$/, "");
    if (v) p.set(k, k === "ignore" ? raw.replace(/\s+/g, "") : (k === "twitch" || k === "kick") ? v.toLowerCase() : v);
  }
  for (const [k, def] of Object.entries(ALL)) {
    const e = $(k);
    if (!e) continue;
    const v = e.type === "checkbox" ? e.checked : e.tagName === "SELECT" ? e.value : parseFloat(e.value);
    if (typeof v === "number" && !Number.isFinite(v)) continue;
    if (v !== def) p.set(k, typeof v === "boolean" ? (v ? "1" : "0") : String(v));
  }
  return p;
}

let previewTimer = null;
let lastPreview = "";
function update() {
  const p = read();
  const hasChannel = p.has("twitch") || p.has("kick") || p.has("kickchatroom");
  $("url").value = hasChannel ? `${new URL("/emotewall", location.href).href}?${p.toString().replace(/%2C/gi, ",")}` : "";
  const look = new URLSearchParams({ demo: "1" });
  for (const [k, v] of p) if (!CHANNEL.has(k) && k !== "ignore") look.set(k, v);
  const src = `/emotewall.html?${look}`;
  if (src !== lastPreview) {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => { $("preview").src = src; lastPreview = src; }, 300);
  }
}

function apply(saved) {
  for (const k of TEXT) if ($(k)) $(k).value = saved.get(k) || "";
  for (const [k, def] of Object.entries(ALL)) {
    const e = $(k);
    if (!e) continue;
    if (e.type === "checkbox") e.checked = saved.has(k) ? saved.get(k) === "1" : def;
    else e.value = saved.get(k) ?? def;
  }
}
function reset() {
  apply(new URLSearchParams());
  $("load").value = "";
}

reset();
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
