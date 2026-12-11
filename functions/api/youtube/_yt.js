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

export function continuationOf(lcc) {
  const c = lcc?.continuations?.[0] || {};
  const d = c.invalidationContinuationData || c.timedContinuationData || c.reloadContinuationData;
  return d ? { token: d.continuation, timeoutMs: d.timeoutMs ?? 1500 } : null;
}
