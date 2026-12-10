// Keeps messages in arrival order while giving each sender's 7TV data
// (paint, badge, personal emotes) a short moment to load before rendering.
import { stv } from "./seventv.js";

let chain = Promise.resolve();
const WAIT_MS = 800;

export function enqueue(userKey, render) {
  const ready = userKey
    ? Promise.race([stv.ensureUser(userKey), new Promise((r) => setTimeout(r, WAIT_MS))])
    : Promise.resolve();
  chain = chain.then(() => ready).then(render).catch((e) => console.error("[overlay] render failed", e));
}
