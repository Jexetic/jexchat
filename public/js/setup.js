// Chat overlay setup page (/create/chat): builds the overlay URL and drives the preview.
// Defaults come from the overlay's own config, so the two always agree.
import { DEFAULTS } from "./config.js";
import { setupForm } from "./setupform.js";

setupForm({ defaults: DEFAULTS, url: "/overlay.html", preview: "/overlay.html" });
