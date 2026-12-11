// Renders every message the moment it arrives. The sender's 7TV data (paint,
// badge, personal emotes) is fetched alongside, and the row is updated in
// place when it lands, so nothing waits on the network.
import { stv } from "./seventv.js";

export function enqueue(userKey, render) {
  if (userKey) stv.ensureUser(userKey);
  try { render(); } catch (e) { console.error("[overlay] render failed", e); }
}
