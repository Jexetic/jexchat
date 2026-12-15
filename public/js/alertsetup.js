// Alerts setup page (/create/alerts): builds the /alerts URL and drives the preview.
import { ALERT_DEFAULTS } from "./config.js";
import { setupForm } from "./setupform.js";

setupForm({ defaults: ALERT_DEFAULTS, url: "/alerts", preview: "/alerts.html" });
