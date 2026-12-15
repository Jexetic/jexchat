// /dock: builds a dock=1 chat URL and opens it in a new tab.
// Dock mode never fades unless fade is set, so the page's fade box starts at 0.
import { DEFAULTS } from "./config.js";
import { setupForm } from "./setupform.js";

setupForm({ defaults: { ...DEFAULTS, fade: 0 }, url: "/overlay.html", preview: "/overlay.html", fixed: { dock: "1" } });
