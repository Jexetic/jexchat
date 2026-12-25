// Shared by the setup pages (/create/chat, /create/alerts, /create/emotewall, /create/combos and /dock): reads the
// form into a URL, drives the live preview, and handles Load, Copy and Open.
const $ = (id) => document.getElementById(id);

const CHANNEL = ["twitch", "kick", "kickchatroom", "kickchannel", "kickuser"];
const LISTS = ["ignore", "censorwords"]; // comma separated, spaces dropped

// defaults: the page's options and their defaults (from config.js), by URL name.
// url: the address the built URL points at. preview: the page the preview frame shows.
// fixed: params every URL carries, such as dock=1 on /dock. Copy and Load are optional.
export function setupForm({ defaults, url, preview, fixed = {} }) {
  const text = [...CHANNEL, ...LISTS];

  function read() {
    const p = new URLSearchParams(fixed);
    for (const k of text) {
      if (!$(k)) continue; // a field missing from a stale cached page must not break the generator
      const raw = $(k).value;
      const v = raw.trim().replace(/^.*(twitch\.tv|kick\.com)\//i, "").replace(/\/.*$/, "");
      if (!v) continue;
      p.set(k, LISTS.includes(k) ? raw.replace(/\s+/g, "") : k === "twitch" || k === "kick" ? v.toLowerCase() : v);
    }
    for (const [k, def] of Object.entries(defaults)) {
      const e = $(k);
      if (!e) continue;
      const v = e.type === "checkbox" ? e.checked
        : e.tagName === "SELECT" ? e.value
        : e.type === "text" ? e.value.trim()
        : Math.round(parseFloat(e.value) * 100) / 100;
      if (typeof v === "number" && !Number.isFinite(v)) continue;
      if (v !== def) p.set(k, typeof v === "boolean" ? (v ? "1" : "0") : String(v));
    }
    return p;
  }

  let previewTimer = null;
  let lastPreview = "";
  function update() {
    const p = read();
    const hasChannel = p.has("twitch") || p.has("kick") || p.has("kickchatroom") || p.has("youtube");
    $("url").value = hasChannel ? `${new URL(url, location.href).href}?${p.toString().replace(/%2C/gi, ",")}` : "";
    // The preview shows the look only: sample chat, no channel.
    const look = new URLSearchParams({ demo: "1" });
    for (const [k, v] of p) if (!CHANNEL.includes(k) && k !== "ignore") look.set(k, v);
    const src = `${preview}?${look}`;
    if (src !== lastPreview) {
      clearTimeout(previewTimer);
      previewTimer = setTimeout(() => { $("preview").src = src; lastPreview = src; }, 300);
    }
  }

  function apply(saved) {
    for (const k of text) if ($(k)) $(k).value = saved.get(k) || "";
    for (const [k, def] of Object.entries(defaults)) {
      const e = $(k);
      if (!e) continue;
      if (e.type === "checkbox") e.checked = saved.has(k) ? saved.get(k) === "1" : def;
      else e.value = saved.get(k) ?? def;
    }
  }

  // The form always starts from the defaults: nothing is remembered between visits.
  function reset() {
    apply(new URLSearchParams());
    if ($("load")) $("load").value = "";
  }

  reset();
  // Coming back with the Back button can restore the old page from cache; reset that too.
  addEventListener("pageshow", (e) => { if (e.persisted) { reset(); update(); } });
  document.querySelectorAll("input:not(#load), select").forEach((i) => i.addEventListener("input", update));
  if ($("loadbtn")) $("loadbtn").onclick = () => {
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
  if ($("copy")) $("copy").onclick = async () => {
    const v = $("url").value;
    if (!v) return;
    try { await navigator.clipboard.writeText(v); } catch { $("url").select(); document.execCommand("copy"); }
    $("copy").textContent = "Copied";
    setTimeout(() => ($("copy").textContent = "Copy"), 1200);
  };
  $("open").onclick = () => $("url").value && window.open($("url").value, "_blank");
  update();
}
