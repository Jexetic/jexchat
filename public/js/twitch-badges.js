// Twitch chat badge images, from the public IVR API (no keys needed).
// FFZ custom moderator / VIP badges for the channel replace Twitch's own.
import { ffzRoom, srcsetOf } from "./thirdparty.js";
import { getJSON, retry } from "./net.js";

const IVR = "https://api.ivr.fi/v2/twitch/badges";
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

// Keeps trying until IVR answers (see retry in net.js).
export async function loadTwitchBadges(login) {
  await Promise.all([
    retry("twitch badges", async () => fill(globalBadges, await getJSON(`${IVR}/global`))),
    login && retry("twitch channel badges", async () => fill(channelBadges, await getJSON(`${IVR}/channel?login=${encodeURIComponent(login)}`))),
  ]);
  console.log(`[twitch badges] ${globalBadges.size} global, ${channelBadges.size} channel`);
}

const PILL = {
  broadcaster: "Host", moderator: "Mod", vip: "VIP", subscriber: "Sub", founder: "Sub",
  partner: "✓", staff: "Staff", "lead_moderator": "Mod",
};

// "moderator/1,subscriber/12" -> badge list.
export function twitchBadges(tag) {
  const out = [];
  for (const b of (tag || "").split(",")) {
    if (!b) continue;
    const set = b.split("/")[0];
    if (set === "moderator" && ffzRoom.mod) {
      out.push({ src: ffzRoom.mod["1"], srcset: srcsetOf(ffzRoom.mod), title: "Moderator", bg: "#00ad03" });
      continue;
    }
    if (set === "vip" && ffzRoom.vip) {
      out.push({ src: ffzRoom.vip["1"], srcset: srcsetOf(ffzRoom.vip), title: "VIP", bg: "#e005b9" });
      continue;
    }
    const badge = channelBadges.get(b) || globalBadges.get(b);
    if (badge) out.push(badge);
    else if (PILL[set]) out.push({ label: PILL[set], cls: set });
  }
  return out;
}
