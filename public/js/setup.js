// Setup page: builds the overlay URL and drives the live preview.
const $ = (id) => document.getElementById(id);

const TEXT = ["twitch", "kick", "youtube", "kickchatroom", "kickchannel", "kickuser", "ignore"];
const NUM = { size: 18, emotescale: 1, outline: 3, max: 40, fade: 0, gifheight: 140, animspeed: 600 };
const SELECT = { animin: "none", animout: "none" };
const BOOL = {
  twitchicon: true, kickicon: true, youtubeicon: true, badges: true, bg: false, shadow: true, replies: true, status: false,
  "7tv": true, personal: true, paints: true, "7tvbadges": true,
  bttv: true, ffz: true, modifiers: true, extbadges: true,
  system: true, shared: true, hidecmds: false, combo: true, gifs: true,
  smooth: false, combobump: false, pronouns: false,
};
const LOOK = ["size", "emotescale", "outline", "shadow", "bg", "twitchicon", "kickicon", "youtubeicon", "badges", "bg", "replies", "7tv", "personal", "paints", "7tvbadges", "bttv", "ffz", "modifiers", "extbadges", "system", "hidecmds", "combo", "gifs", "gifheight", "fade", "animin", "animout", "animspeed", "smooth", "combobump", "pronouns"];

const STORE = "jexchat-setup";

// Accepts @handle, a bare handle, a channel/video URL or a channel ID (UC…).
function youtubeInput(raw) {
  const v = raw.trim();
  if (!v) return "";
  const handle = v.match(/@([\w.-]+)/);
  if (handle) return "@" + handle[1];
  const chan = v.match(/(UC[\w-]{22})/);
  if (chan) return chan[1];
  const vid = v.match(/(?:v=|youtu\.be\/|\/live\/)([\w-]{11})/);
  if (vid) return vid[1];
  return "@" + v.replace(/^.*youtube\.com\//i, "").replace(/\/.*$/, "");
}

function read() {
  const p = new URLSearchParams();
  for (const k of TEXT) {
    const v = k === "youtube" ? youtubeInput($(k).value) : $(k).value.trim().replace(/^.*(twitch\.tv|kick\.com)\//i, "").replace(/\/.*$/, "");
    if (v) p.set(k, k === "ignore" ? $(k).value.replace(/\s+/g, "") : (k === "twitch" || k === "kick") ? v.toLowerCase() : v);
  }
  for (const [k, def] of Object.entries(NUM)) {
    const v = k === "emotescale" ? Math.round(parseFloat($(k).value) * 100) / 100 : parseInt($(k).value, 10);
    if (Number.isFinite(v) && v !== def) p.set(k, String(v));
  }
  for (const [k, def] of Object.entries(SELECT)) {
    if ($(k).value !== def) p.set(k, $(k).value);
  }
  for (const [k, def] of Object.entries(BOOL)) {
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
  const hasChannel = p.has("twitch") || p.has("kick") || p.has("kickchatroom") || p.has("youtube");
  $("url").value = hasChannel ? `${base}?${p.toString().replace(/%2C/gi, ",")}` : "";

  const look = new URLSearchParams({ demo: "1" });
  for (const k of LOOK) if (p.has(k)) look.set(k, p.get(k));
  const src = `overlay.html?${look}`;
  if (src !== lastPreview) {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => { $("preview").src = src; lastPreview = src; }, 300);
  }
  try { localStorage.setItem(STORE, p.toString()); } catch { /* private mode */ }
}

function apply(saved) {
  for (const k of TEXT) $(k).value = saved.get(k) || "";
  for (const [k, def] of Object.entries(NUM)) $(k).value = saved.get(k) ?? def;
  for (const [k, def] of Object.entries(SELECT)) $(k).value = saved.get(k) ?? def;
  for (const [k, def] of Object.entries(BOOL)) $(k).checked = saved.has(k) ? saved.get(k) === "1" : def;
}

function restore() {
  let saved;
  try { saved = new URLSearchParams(localStorage.getItem(STORE) || ""); } catch { return; }
  for (const k of TEXT) if (saved.has(k)) $(k).value = saved.get(k);
  for (const k of Object.keys(NUM)) if (saved.has(k)) $(k).value = saved.get(k);
  for (const k of Object.keys(SELECT)) if (saved.has(k)) $(k).value = saved.get(k);
  for (const k of Object.keys(BOOL)) if (saved.has(k)) $(k).checked = saved.get(k) === "1";
}

restore();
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
