// Twitch chat badge images.
// FFZ custom moderator / VIP badges for the channel replace Twitch's own.
import { ffzRoom } from "./thirdparty.js";

// Primary source: the public IVR API (no keys needed).
// Fallback: this site's /api/twitch/badges function, which uses the Twitch API
// when TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET are set in Cloudflare.

const globalBadges = new Map();  // "set/version" -> badge
const channelBadges = new Map();

function fill(map, sets) {
  for (const set of sets || []) {
    for (const v of set.versions || []) {
      map.set(`${set.set_id}/${v.id}`, {
        src: v.image_url_1x,
        srcset: `${v.image_url_1x} 1x, ${v.image_url_2x} 2x, ${v.image_url_4x} 4x`,
        title: v.title || set.set_id,
      });
    }
  }
}

async function fromIvr(path) {
  const res = await fetch(`https://api.ivr.fi/v2/twitch/badges/${path}`);
  if (!res.ok) throw new Error("ivr " + res.status);
  return res.json();
}
async function fromSelf(login) {
  if (!/^https?:$/.test(location.protocol)) throw new Error("no local api");
  const res = await fetch(`/api/twitch/badges${login ? "?login=" + encodeURIComponent(login) : ""}`);
  if (!res.ok) throw new Error("api " + res.status);
  return res.json(); // { global: [...], channel: [...] } in IVR's shape
}

export async function loadTwitchBadges(login) {
  try {
    const [g, c] = await Promise.all([
      fromIvr("global"),
      login ? fromIvr("channel?login=" + encodeURIComponent(login)).catch(() => []) : [],
    ]);
    fill(globalBadges, g);
    fill(channelBadges, c);
  } catch (e) {
    console.warn("[twitch badges] IVR failed, trying fallback", e.message);
    try {
      const data = await fromSelf(login);
      fill(globalBadges, data.global);
      fill(channelBadges, data.channel);
    } catch (e2) {
      console.warn("[twitch badges] no badge source available", e2.message);
    }
  }
  console.log(`[twitch badges] ${globalBadges.size} global, ${channelBadges.size} channel`);
}

const PILL = {
  broadcaster: "Host", moderator: "Mod", vip: "VIP", subscriber: "Sub", founder: "Sub",
  partner: "✓", staff: "Staff", "lead_moderator": "Mod",
};

// "moderator/1,subscriber/12" -> badge list. `sourceBadges` is used for shared chat.
export function twitchBadges(tag) {
  const out = [];
  for (const b of (tag || "").split(",")) {
    if (!b) continue;
    const set = b.split("/")[0];
    if (set === "moderator" && ffzRoom.mod) {
      out.push({ src: ffzRoom.mod["1"], srcset: Object.entries(ffzRoom.mod).map(([k, v]) => `${v} ${k}x`).join(", "), title: "Moderator", bg: "#00ad03" });
      continue;
    }
    if (set === "vip" && ffzRoom.vip) {
      out.push({ src: ffzRoom.vip["1"], srcset: Object.entries(ffzRoom.vip).map(([k, v]) => `${v} ${k}x`).join(", "), title: "VIP", bg: "#e005b9" });
      continue;
    }
    const badge = channelBadges.get(b) || globalBadges.get(b);
    if (badge) out.push(badge);
    else {
      if (PILL[set]) out.push({ label: PILL[set], cls: set });
    }
  }
  return out;
}
