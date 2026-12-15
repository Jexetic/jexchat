// Emote wall setup page (/create/emotewall): builds the /emotewall URL and drives the preview.
import { WALL_DEFAULTS } from "./config.js";
import { setupForm } from "./setupform.js";

setupForm({ defaults: WALL_DEFAULTS, url: "/emotewall", preview: "/emotewall.html" });
