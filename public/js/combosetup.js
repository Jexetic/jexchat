// Emote combos setup page (/create/combos): builds the /combos URL and drives the preview.
import { COMBO_DEFAULTS } from "./config.js";
import { setupForm } from "./setupform.js";

setupForm({ defaults: COMBO_DEFAULTS, url: "/combos", preview: "/combos.html" });
