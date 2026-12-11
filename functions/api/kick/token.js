// POST /api/kick/token
// Gets a guest token for Kick's chat socket. Kick's API only answers kick.com,
// so the overlay asks through here (approved by the project owner).

export async function onRequest({ request }) {
  if (request.method === "OPTIONS") return new Response(null, { headers: cors() });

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
  return new Response(JSON.stringify(token ? { token } : { error: `kick returned ${res.status}`, body: text.slice(0, 200) }), {
    status: token ? 200 : 502,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...cors() },
  });
}

const cors = () => ({
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
});
