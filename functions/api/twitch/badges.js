// GET /api/twitch/badges?login=channel
// Optional fallback badge source using the official Twitch API.
// Needs TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET set as Cloudflare Pages
// environment variables (Settings → Variables and Secrets). Without them the
// overlay relies on api.ivr.fi only.

let token = null; // { value, expires }

async function appToken(env) {
  if (token && token.expires > Date.now() + 60000) return token.value;
  const res = await fetch("https://id.twitch.tv/oauth2/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: env.TWITCH_CLIENT_ID,
      client_secret: env.TWITCH_CLIENT_SECRET,
      grant_type: "client_credentials",
    }),
  });
  if (!res.ok) throw new Error("token " + res.status);
  const d = await res.json();
  token = { value: d.access_token, expires: Date.now() + d.expires_in * 1000 };
  return token.value;
}

async function helix(env, path) {
  const res = await fetch("https://api.twitch.tv/helix/" + path, {
    headers: { "Client-Id": env.TWITCH_CLIENT_ID, Authorization: "Bearer " + (await appToken(env)) },
  });
  if (!res.ok) throw new Error(`helix ${path} ${res.status}`);
  return (await res.json()).data || [];
}

// Helix badge sets -> the IVR shape the overlay reads.
const toIvr = (sets) =>
  sets.map((s) => ({
    set_id: s.set_id,
    versions: s.versions.map((v) => ({
      id: v.id,
      title: v.title,
      image_url_1x: v.image_url_1x,
      image_url_2x: v.image_url_2x,
      image_url_4x: v.image_url_4x,
    })),
  }));

export async function onRequestGet({ request, env }) {
  if (!env.TWITCH_CLIENT_ID || !env.TWITCH_CLIENT_SECRET) {
    return json({ error: "TWITCH_CLIENT_ID / TWITCH_CLIENT_SECRET not configured" }, 501);
  }
  const login = (new URL(request.url).searchParams.get("login") || "").toLowerCase();
  try {
    const global = toIvr(await helix(env, "chat/badges/global"));
    let channel = [];
    if (/^[a-z0-9_]{1,25}$/.test(login)) {
      const [user] = await helix(env, "users?login=" + login);
      if (user) channel = toIvr(await helix(env, "chat/badges?broadcaster_id=" + user.id));
    }
    return json({ global, channel }, 200, 3600);
  } catch (e) {
    return json({ error: e.message }, 502);
  }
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
