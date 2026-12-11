// Kick chat through Kick's public Pusher WebSocket.
import { config } from "./config.js";
import { addMessage, addSystem, removeById, removeByUser, clearPlatform, setStatus } from "./render.js";
import { stv } from "./seventv.js";
import { enqueue } from "./pipeline.js";

const PUSHER = "wss://ws-us2.pusher.com/app/32cbd69e4b950bf97679?protocol=7&client=js&version=8.4.0&flash=false";

let subBadges = []; // [{months, src}] sorted by months descending

// Channel info: tries Kick directly, then this site's /api/kick function.
async function lookupChannel(slug) {
  const tries = [`https://kick.com/api/v2/channels/${encodeURIComponent(slug)}`];
  if (/^https?:$/.test(location.protocol)) tries.push(`/api/kick/${encodeURIComponent(slug)}`);
  let lastErr;
  for (const url of tries) {
    try {
      const res = await fetch(url, { headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const d = await res.json();
      if (!d?.chatroom?.id) throw new Error("no chatroom in response");
      return {
        channelId: String(d.id),
        userId: String(d.user_id),
        chatroomId: String(d.chatroom.id),
        subscriberBadges: d.subscriber_badges || [],
      };
    } catch (e) {
      lastErr = e;
      console.warn(`[kick] lookup via ${url} failed: ${e.message}`);
    }
  }
  throw lastErr;
}

export function kickFragments(content) {
  const out = [];
  const re = /\[emote:(\d+):([^\]]*)\]/g;
  let last = 0, m;
  while ((m = re.exec(content))) {
    if (m.index > last) out.push({ type: "text", text: content.slice(last, m.index) });
    out.push({ type: "emote", provider: "kick", name: m[2], src: `https://files.kick.com/emotes/${m[1]}/fullsize` });
    last = re.lastIndex;
  }
  if (last < content.length) out.push({ type: "text", text: content.slice(last) });
  return out;
}

const PILL = {
  broadcaster: "Host", moderator: "Mod", vip: "VIP", og: "OG", founder: "Founder",
  verified: "✓", staff: "Staff", sub_gifter: "Gifter", trainwreckstv: "TW", sidekick: "Sidekick",
};

function kickBadges(list, v2) {
  // Newer Kick messages carry badge images (badges_v2); use them when present.
  if (v2?.length) {
    return v2
      .filter((b) => b.image_url)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      .map((b) => ({ src: b.image_url, title: b.name }));
  }
  const out = [];
  for (const b of list || []) {
    if (b.type === "subscriber") {
      const months = b.count || 1;
      const img = subBadges.find((s) => s.months <= months) || subBadges[subBadges.length - 1];
      out.push(img ? { src: img.src, title: `${months}-month subscriber` } : { label: "Sub", cls: "subscriber" });
    } else if (PILL[b.type]) {
      out.push({ label: PILL[b.type], cls: b.type });
    }
  }
  return out;
}

function handleChat(d) {
  const s = d.sender || {};
  const ident = s.identity || {};
  const userKey = s.id ? "kick:" + s.id : "";
  const reply =
    d.type === "reply" && d.metadata?.original_sender
      ? { user: d.metadata.original_sender.username, text: d.metadata.original_message?.content?.replace(/\[emote:\d+:([^\]]*)\]/g, "$1") || "" }
      : null;
  const native = kickFragments(d.content || "");
  enqueue(userKey, () =>
    addMessage({
      platform: "kick",
      id: d.id,
      userKey,
      login: s.slug || s.username,
      user: s.username || "?",
      color: ident.color,
      badges: kickBadges(ident.badges, ident.badges_v2),
      fragments: stv.tokenize(native, "kick", userKey),
      reply,
    })
  );
}

function sys(kind, text, extra = {}) {
  addSystem({ platform: "kick", kind, text, ...extra });
}

function handleEvent(event, d) {
  switch (event) {
    case "App\\Events\\ChatMessageEvent": handleChat(d); break;
    case "App\\Events\\MessageDeletedEvent": removeById(d?.message?.id); break;
    case "App\\Events\\UserBannedEvent": // bans and timeouts
      if (d?.user?.id) removeByUser("kick:" + d.user.id);
      break;
    case "App\\Events\\ChatroomClearEvent": clearPlatform("kick"); break;
    case "App\\Events\\SubscriptionEvent":
      sys("sub", d.months > 1 ? `${d.username} subscribed for ${d.months} months!` : `${d.username} just subscribed!`);
      break;
    case "App\\Events\\GiftedSubscriptionsEvent": {
      const n = d.gifted_usernames?.length || 1;
      sys("subgift", `${d.gifter_username || "Anonymous"} gifted ${n} sub${n === 1 ? "" : "s"}!` +
        (d.gifter_total ? ` They've gifted ${d.gifter_total} in the channel.` : ""));
      break;
    }
    case "App\\Events\\StreamHostEvent":
      sys("raid", `${d.host_username} is hosting with ${d.number_viewers ?? 0} viewers!` + (d.optional_message ? ` "${d.optional_message}"` : ""));
      break;
    case "App\\Events\\RewardRedeemedEvent":
      sys("redeem", `${d.username || "Someone"} redeemed ${d.reward_title}` + (d.user_input ? `: ${d.user_input}` : ""));
      break;
    case "KicksGifted":
    case "App\\Events\\KicksGifted": {
      const who = d.sender?.username || "Someone";
      const amt = d.gift?.amount ? `${d.gift.amount} Kicks` : "Kicks";
      sys("kicks", `${who} sent ${amt}${d.gift?.name ? " (" + d.gift.name + ")" : ""}` + (d.message ? `: ${d.message}` : ""));
      break;
    }
    default:
      if (!event.startsWith("pusher")) console.debug("[kick] unhandled event", event, d);
  }
}

export async function connectKick() {
  let info = {
    chatroomId: config.kickChatroom,
    channelId: config.kickChannel,
    userId: config.kickUser,
    subscriberBadges: [],
  };
  if (config.kick && !info.chatroomId) {
    setStatus("Kick", "looking up channel…");
    try {
      info = await lookupChannel(config.kick);
    } catch (e) {
      setStatus("Kick", `couldn't look up "${config.kick}" (${e.message}). Add kickchatroom=ID to the URL.`, true);
      return;
    }
  }
  subBadges = (info.subscriberBadges || [])
    .map((b) => ({ months: b.months, src: b.badge_image?.src }))
    .filter((b) => b.src)
    .sort((a, b) => b.months - a.months);
  if (info.userId) stv.loadChannel("kick", info.userId);

  const channels = [`chatrooms.${info.chatroomId}.v2`, `chatroom_${info.chatroomId}`];
  if (info.channelId) channels.push(`channel.${info.channelId}`, `channel_${info.channelId}`);

  let attempt = 0;
  const open = () => {
    setStatus("Kick", "connecting…");
    const ws = new WebSocket(PUSHER);
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      let d = msg.data;
      if (typeof d === "string") { try { d = JSON.parse(d); } catch { /* keep string */ } }
      switch (msg.event) {
        case "pusher:connection_established":
          for (const c of channels) ws.send(JSON.stringify({ event: "pusher:subscribe", data: { auth: "", channel: c } }));
          break;
        case "pusher_internal:subscription_succeeded":
          if (msg.channel === channels[0]) { attempt = 0; setStatus("Kick", "connected to " + (config.kick || info.chatroomId)); }
          break;
        case "pusher:ping": ws.send(JSON.stringify({ event: "pusher:pong", data: {} })); break;
        case "pusher:error": setStatus("Kick", "error: " + (d?.message || "unknown"), true); break;
        default: handleEvent(msg.event, d || {});
      }
    };
    ws.onclose = () => {
      const wait = Math.min(30000, 1000 * 2 ** attempt++);
      setStatus("Kick", `disconnected, retrying in ${Math.round(wait / 1000)}s`);
      setTimeout(open, wait);
    };
    ws.onerror = () => ws.close();
  };
  open();
}

export const feedKickEvent = handleEvent;
