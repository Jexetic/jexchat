// GET /api/youtube/start?channel=@handle | UC… channel ID | 11-char video ID
// Finds the channel's live stream and returns what the overlay needs to start reading chat.
import { HEADERS, json } from "./_yt.js";

export async function onRequestGet({ request }) {
  const input = (new URL(request.url).searchParams.get("channel") || "").trim();
  let videoId = /^[\w-]{11}$/.test(input) && !input.startsWith("@") ? input : null;
  let channelId = null;

  if (!videoId) {
    let path;
    if (/^@[\w.-]{1,100}$/.test(input)) path = input;
    else if (/^UC[\w-]{22}$/.test(input)) path = `channel/${input}`;
    else return json({ error: "use an @handle or a channel ID" }, 400);

    const res = await fetch(`https://www.youtube.com/${path}/live`, { headers: HEADERS });
    if (res.status === 404) return json({ error: "channel not found", notFound: true }, 404);
    if (!res.ok) return json({ error: `YouTube returned ${res.status}` }, 502);
    const html = await res.text();
    const canon = html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})"/);
    if (!canon || !/"isLive(?:Now)?":true/.test(html)) return json({ error: "not live", offline: true }, 404);
    videoId = canon[1];
    channelId = html.match(/"videoDetails":\{[^}]*?"channelId":"(UC[\w-]{22})"/)?.[1] || html.match(/"externalId":"(UC[\w-]{22})"/)?.[1] || html.match(/"channelId":"(UC[\w-]{22})"/)?.[1] || null;
  }

  const res = await fetch(`https://www.youtube.com/live_chat?is_popout=1&v=${videoId}`, { headers: HEADERS });
  if (!res.ok) return json({ error: `YouTube returned ${res.status}` }, 502);
  const html = await res.text();
  // Regexes rather than parsing the whole page, to stay well inside the free plan's CPU limit.
  // Prefer the "Live chat" view (every message) over the default "Top chat" (filtered).
  const live = html.match(/"title":"Live chat"[^{}]*?"continuation":\{"reloadContinuationData":\{"continuation":"([^"]+)"/)?.[1];
  const cont = live || html.match(/"(?:invalidation|timed|reload)ContinuationData":\{(?:[^{}]|\{[^{}]*\})*?"continuation":"([^"]+)"/)?.[1];
  if (!cont) {
    const why = html.match(/"messageRenderer":\{"text":\{"runs":\[\{"text":"([^"]+)"/)?.[1] || "this stream has no live chat";
    return json({ error: why, noChat: true, videoId }, 404);
  }

  return json({
    videoId,
    channelId: channelId || html.match(/"channelId":"(UC[\w-]{22})"/)?.[1] || null,
    clientVersion: html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/)?.[1] || "2.20241210.01.00",
    continuation: cont,
    skipFirst: !!live, // a reload token first returns recent history, which the overlay skips
  });
}
