// Reads a channel's live chat from YouTube's own web chat (no API key).
// The same requests youtube.com's chat popout makes.

export const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Accept-Language": "en-US,en;q=0.9",
};
const DEFAULT_VERSION = "2.20241210.01.00";

// @handle, UC… channel ID or 11-character video ID, else null.
export function normalizeChannel(raw) {
  const v = String(raw || "").trim();
  if (/^@[\w.-]{1,100}$/.test(v)) return v.toLowerCase();
  if (/^UC[\w-]{22}$/.test(v)) return v;
  if (/^[\w-]{11}$/.test(v)) return v;
  return null;
}

// Finds the channel's live stream and the token to start reading its chat.
// Returns { state: "live", videoId, channelId, clientVersion, continuation, skipFirst }
// or { state: "notfound" | "offline" | "nochat" | "error", text }.
export async function findLive(channel, fetchFn = fetch) {
  let videoId = /^[\w-]{11}$/.test(channel) && !channel.startsWith("@") ? channel : null;
  let channelId = null;

  if (!videoId) {
    const path = channel.startsWith("@") ? channel : `channel/${channel}`;
    const res = await fetchFn(`https://www.youtube.com/${path}/live`, { headers: HEADERS });
    if (res.status === 404) return { state: "notfound", text: `channel "${channel}" not found. Check the spelling.` };
    if (!res.ok) return { state: "error", text: `YouTube returned ${res.status}` };
    const html = await res.text();
    const canon = html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})"/);
    if (!canon || !/"isLive(?:Now)?":true/.test(html)) return { state: "offline" };
    videoId = canon[1];
    channelId = html.match(/"videoDetails":\{[^}]*?"channelId":"(UC[\w-]{22})"/)?.[1] || html.match(/"externalId":"(UC[\w-]{22})"/)?.[1] || null;
  }

  const res = await fetchFn(`https://www.youtube.com/live_chat?is_popout=1&v=${videoId}`, { headers: HEADERS });
  if (!res.ok) return { state: "error", text: `YouTube returned ${res.status}` };
  const html = await res.text();
  // Regexes rather than parsing the whole page, to keep CPU time low.
  // Prefer the "Live chat" view (every message) over the default "Top chat" (filtered).
  const live = html.match(/"title":"Live chat"[^{}]*?"continuation":\{"reloadContinuationData":\{"continuation":"([^"]+)"/)?.[1];
  const continuation = live || html.match(/"(?:invalidation|timed|reload)ContinuationData":\{(?:[^{}]|\{[^{}]*\})*?"continuation":"([^"]+)"/)?.[1];
  if (!continuation) {
    const why = html.match(/"messageRenderer":\{"text":\{"runs":\[\{"text":"([^"]+)"/)?.[1] || "this stream has no live chat";
    return { state: "nochat", text: why, videoId };
  }
  return {
    state: "live",
    videoId,
    channelId: channelId || html.match(/"channelId":"(UC[\w-]{22})"/)?.[1] || null,
    clientVersion: html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/)?.[1] || DEFAULT_VERSION,
    continuation,
    skipFirst: !!live, // a reload token first returns recent history, which overlays skip
  };
}

// One poll: { actions, continuation } or { ended: true }. Throws on HTTP errors.
export async function getChat(continuation, clientVersion, fetchFn = fetch) {
  const res = await fetchFn("https://www.youtube.com/youtubei/v1/live_chat/get_live_chat?prettyPrint=false", {
    method: "POST",
    headers: { ...HEADERS, "Content-Type": "application/json" },
    body: JSON.stringify({ context: { client: { clientName: "WEB", clientVersion: clientVersion || DEFAULT_VERSION, hl: "en", gl: "US" } }, continuation }),
  });
  if (!res.ok) throw new Error(`YouTube returned ${res.status}`);
  const lcc = (await res.json())?.continuationContents?.liveChatContinuation;
  const c = lcc?.continuations?.[0] || {};
  const d = c.invalidationContinuationData || c.timedContinuationData || c.reloadContinuationData;
  if (!d?.continuation) return { ended: true };
  return { actions: lcc.actions || [], continuation: d.continuation };
}
