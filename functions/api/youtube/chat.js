// POST /api/youtube/chat  { continuation, clientVersion }
// Returns new chat actions and the next continuation token.
import { HEADERS, json, continuationOf } from "./_yt.js";

export async function onRequestPost({ request }) {
  let body;
  try { body = await request.json(); } catch { return json({ error: "bad request" }, 400); }
  const continuation = String(body?.continuation || "");
  const clientVersion = String(body?.clientVersion || "2.20241210.01.00").slice(0, 40);
  if (!continuation || continuation.length > 4000) return json({ error: "bad continuation" }, 400);

  const res = await fetch("https://www.youtube.com/youtubei/v1/live_chat/get_live_chat?prettyPrint=false", {
    method: "POST",
    headers: { ...HEADERS, "Content-Type": "application/json" },
    body: JSON.stringify({ context: { client: { clientName: "WEB", clientVersion, hl: "en", gl: "US" } }, continuation }),
  });
  if (!res.ok) return json({ error: `YouTube returned ${res.status}` }, 502);
  const d = await res.json();
  const lcc = d?.continuationContents?.liveChatContinuation;
  const cont = continuationOf(lcc);
  if (!cont) return json({ ended: true, actions: [] });
  return json({ continuation: cont.token, timeoutMs: cont.timeoutMs, actions: lcc.actions || [] });
}
