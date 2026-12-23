// Alerts setup page (/create/alerts): builds the /alerts URL and drives the preview.
import { ALERT_DEFAULTS } from "./config.js";
import { setupForm } from "./setupform.js";

setupForm({ defaults: ALERT_DEFAULTS, url: "/alerts", preview: "/alerts.html" });

// Play an alert's sound at its volume (the preview is silent). One at a time; pressing again starts over.
const player = new Audio();
for (const b of document.querySelectorAll("[data-play]")) b.onclick = async () => {
  const src = document.getElementById("snd" + b.dataset.play).value.trim();
  if (!src) return;
  player.src = src;
  player.volume = document.getElementById("vol" + b.dataset.play).value / 100;
  try { await player.play(); } catch (e) {
    if (e.name === "AbortError") return; // another Play took over
    b.textContent = "Can't play";
    setTimeout(() => (b.textContent = "Play"), 1500);
  }
};
