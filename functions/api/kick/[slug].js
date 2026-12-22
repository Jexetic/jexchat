// GET /api/kick/:slug
// Fallback for when the browser can't reach Kick's channel API directly.
// Returns only the fields the overlay needs.

export async function onRequestGet({ params }) {
  const slug = String(params.slug || "").toLowerCase();
  if (!/^[a-z0-9_-]{1,64}$/.test(slug)) return json({ error: "bad channel name" }, 400);

  const res = await fetch(`https://kick.com/api/v2/channels/${slug}`, {
    headers: {
      Accept: "application/json",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
    },
    cf: { cacheEverything: true, cacheTtlByStatus: { "200-299": 3600, "300-599": 0 } }, // never keep an error
  });
  if (res.status === 404) return json({ error: "channel not found" }, 404);
  if (!res.ok) return json({ error: `kick returned ${res.status}` }, 502);

  let d;
  try { d = await res.json(); } catch { return json({ error: "kick returned non-JSON (likely blocked)" }, 502); }
  if (!d?.chatroom?.id) return json({ error: "channel not found" }, 404);

  return json({
    id: d.id,
    user_id: d.user_id,
    slug: d.slug,
    chatroom: { id: d.chatroom.id },
    subscriber_badges: (d.subscriber_badges || []).map((b) => ({ months: b.months, badge_image: { src: b.badge_image?.src } })),
  }, 200, 3600);
}

function json(body, status = 200, maxAge = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "access-control-allow-origin": "*",
      "cache-control": maxAge ? `public, max-age=${maxAge}` : "no-store",
    },
  });
}
