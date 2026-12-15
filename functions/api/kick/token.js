// POST /api/kick/token
// Gets a guest token for Kick's chat socket. Kick's API only answers kick.com,
// so the overlay asks through here (approved by the project owner).
// Only pages served from this same site may use it, so other sites can't spend its quota.

export async function onRequestPost({ request }) {
  if (!sameSite(request)) return json({ error: "forbidden" }, 403);

  const res = await fetch("https://web.kick.com/api/v1/realtime/auth/connection", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      origin: "https://kick.com",
      referer: "https://kick.com/",
      "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
    },
    body: JSON.stringify({ client_id: crypto.randomUUID() }),
  });
  const text = await res.text();
  let token = null;
  try { token = JSON.parse(text)?.data?.token || null; } catch { /* not JSON */ }
  return token ? json({ token }) : json({ error: `kick returned ${res.status}`, body: text.slice(0, 200) }, 502);
}

// Browsers always send Origin on a POST; it must be this site's own address.
function sameSite(request) {
  try { return new URL(request.headers.get("origin")).host === new URL(request.url).host; } catch { return false; }
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
