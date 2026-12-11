// Shared helpers for the YouTube live chat relay.
// YouTube's chat endpoints don't allow cross-origin requests from the overlay,
// so these Pages Functions fetch them server-side and pass back only chat data.

export const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Accept-Language": "en-US,en;q=0.9",
};

export function json(body, status = 200, maxAge = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "access-control-allow-origin": "*",
      "cache-control": maxAge ? `public, max-age=${maxAge}` : "no-store",
    },
  });
}

// Pulls a JSON object assigned in a page script, e.g. `var ytInitialData = {...};`
export function extractJson(html, marker) {
  const i = html.indexOf(marker);
  if (i < 0) return null;
  const start = html.indexOf("{", i);
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let k = start; k < html.length; k++) {
    const c = html[k];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(html.slice(start, k + 1)); } catch { return null; }
      }
    }
  }
  return null;
}

export function continuationOf(lcc) {
  const c = lcc?.continuations?.[0] || {};
  const d = c.invalidationContinuationData || c.timedContinuationData || c.reloadContinuationData;
  return d ? { token: d.continuation, timeoutMs: d.timeoutMs ?? 1500 } : null;
}
