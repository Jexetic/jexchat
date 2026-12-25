// Kick chat through Kick's Centrifugo WebSocket, via this site's relay.
import { config } from "./config.js";
import { addMessage, addSystem, removeById, removeByUser, clearPlatform, setStatus } from "./render.js";
import { stv } from "./seventv.js";
import { getJSON, retry } from "./net.js";

// Kick moved chat to a Centrifugo socket in Oct 2026. It only accepts kick.com,
// so the overlay connects through this site's relay (functions/api/kick/).
const RELAY_WS = location.origin.replace(/^http/, "ws") + "/api/kick/ws";
const RELAY_TOKEN = "/api/kick/token";

async function guestToken() {
  // A hung request would stall reconnecting for good, so give up after 10s.
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 10000);
  const res = await fetch(RELAY_TOKEN, { method: "POST", signal: ac.signal }).finally(() => clearTimeout(t));
  const d = await res.json().catch(() => ({}));
  if (!res.ok || !d.token) throw new Error(d.error || `token HTTP ${res.status}`);
  return d.token;
}

let subBadges = []; // [{months, src}] sorted by months descending

// Channel info: tries Kick directly, then this site's /api/kick function.
// Throws an error marked `permanent` when the channel doesn't exist.
async function lookupChannel(slug) {
  const tries = [`https://kick.com/api/v2/channels/${encodeURIComponent(slug)}`];
  if (/^https?:$/.test(location.protocol)) tries.push(`/api/kick/${encodeURIComponent(slug)}`);
  let lastErr;
  for (const url of tries) {
    try {
      const d = await getJSON(url, { headers: { Accept: "application/json" } });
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
      if (e.status === 404) break;
    }
  }
  throw lastErr;
}

export function kickFragments(content) {
  content = typeof content === "string" ? content : content == null ? "" : String(content);
  const out = [];
  const re = /\[emote:(\d+):([^\]]*)\]/g;
  let last = 0, m;
  while ((m = re.exec(content))) {
    // Kick often sends emotes glued to words ("[emote:1:KEKW]test"); keep a space between them.
    if (m.index > last) out.push({ type: "text", text: content.slice(last, m.index).replace(/(\S)$/, "$1 ").replace(/^(\S)/, last ? " $1" : "$1") });
    out.push({ type: "emote", provider: "kick", name: m[2], src: `https://files.kick.com/emotes/${m[1]}/fullsize` });
    last = re.lastIndex;
  }
  if (last < content.length) out.push({ type: "text", text: content.slice(last).replace(/^(\S)/, last ? " $1" : "$1") });
  return out;
}

// Kick's own role badge art (copied from kick.com), served from /img/kick/.
const ROLE_ICONS = new Set(["broadcaster", "moderator", "vip", "og", "founder", "verified", "staff", "sub_gifter", "sidekick", "subscriber"]);
// Same order kick.com uses for these.
const ROLE_ORDER = { trainwreckstv: 0, staff: 1, bot: 2, broadcaster: 3, moderator: 4, vip: 5, og: 6, subscriber: 7, founder: 8, sub_gifter: 9, sidekick: 10, verified: 11 };
const ROLE_TITLE = { broadcaster: "Broadcaster", moderator: "Moderator", vip: "VIP", og: "OG", founder: "Founder", verified: "Verified", staff: "Staff", sub_gifter: "Sub Gifter", sidekick: "Sidekick" };
const PILL = { trainwreckstv: "TW", bot: "Bot" };

function kickBadges(list, v2) {
  // badges_v2 only carries Kick's global badges (levels, event badges).
  // Channel roles and sub badges still come in the older "badges" list, so show both.
  const out = [];
  const v2Names = new Set();
  for (const b of [...(Array.isArray(v2) ? v2 : [])].filter((b) => b && typeof b === "object").sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))) {
    if (!b.image_url) continue;
    // Kick lists every badge a user owns; it only shows the ones they picked (selected: false = owned, not shown).
    // The level badge is the exception: kick.com shows it either way.
    if (b.selected === false && String(b.name).toLowerCase() !== "level") continue;
    v2Names.add(String(b.name || "").toLowerCase());
    out.push({ src: b.image_url, title: b.name });
  }
  const roles = [...(Array.isArray(list) ? list : [])].filter((b) => b && typeof b === "object").sort((a, b) => (ROLE_ORDER[a.type] ?? 99) - (ROLE_ORDER[b.type] ?? 99));
  for (const b of roles) {
    if (v2Names.has(String(b.type).toLowerCase())) continue;
    if (b.type === "subscriber") {
      const months = b.count || 1;
      const img = subBadges.find((s) => s.months <= months) || subBadges[subBadges.length - 1];
      out.push({ src: img?.src || "/img/kick/subscriber.svg", title: `${months}-month subscriber` });
    } else if (ROLE_ICONS.has(b.type)) {
      out.push({ src: `/img/kick/${b.type}.svg`, title: ROLE_TITLE[b.type] || b.text || b.type });
    } else if (PILL[b.type]) {
      out.push({ label: PILL[b.type], cls: b.type });
    }
  }
  return out;
}

function kickRoles(badges) {
  if (!Array.isArray(badges)) badges = [];
  const has = (...types) => badges.some((b) => types.includes(b?.type));
  return { sub: has("subscriber", "founder"), vip: has("vip"), mod: has("moderator"), owner: has("broadcaster") };
}

// Who sent a chat line: shared by messages and shared resubs.
function sender(d) {
  const s = d.sender || {};
  const ident = s.identity || {};
  return {
    platform: "kick",
    id: d.id,
    userKey: s.id ? "kick:" + s.id : "",
    login: s.slug || s.username,
    color: ident.color,
    badges: kickBadges(ident.badges, ident.badges_v2),
    roles: kickRoles(ident.badges),
  };
}

function handleChat(d) {
  const s = d.sender || {};
  if (typeof d.content !== "string") d.content = d.content == null ? "" : String(d.content);
  if (!s.username && !d.content.trim()) return; // nothing to show (a broken payload)
  const reply =
    d.type === "reply" && d.metadata?.original_sender
      ? { user: d.metadata.original_sender.username, text: d.metadata.original_message?.content?.replace(/\[emote:\d+:([^\]]*)\]/g, "$1") || "" }
      : null;
  const native = kickFragments(d.content || "");
  if (d.type === "celebration") {
    // A viewer sharing their resub: Kick sends it as a chat line holding just "🎉"
    // (or what they typed). Show it as a resub event, like Twitch.
    const c = d.metadata?.celebration || {};
    const months = +c.total_months || 0;
    const who = s.username || "Someone";
    const typed = (d.content || "").trim() && (d.content || "").trim() !== "🎉";
    addSystem({
      ...sender(d),
      kind: "resub",
      text: months > 1 ? `${who} resubscribed for ${months} months!` : `${who} subscribed!`,
      user: who,
      fragments: typed ? native : [],
    });
    return;
  }
  addMessage({ ...sender(d), user: s.username || "?", fragments: native, reply });
}

// Text typed with a redeem or gift: shown on the event's own line, and removed if its sender is banned.
const typed = (userId, text) => ({ userKey: userId ? "kick:" + userId : "", typed: [{ type: "text", text: ": " }, ...kickFragments(text)] });

function sys(kind, text, extra = {}) {
  addSystem({ platform: "kick", kind, text, ...extra });
}

function handleEvent(event, d) {
  if (!d || typeof d !== "object") d = {};
  // Kick sends some events as "App\Events\ChatMessageEvent" and some without the prefix.
  const name = String(event || "").replace(/^App\\Events\\/, "");
  try { handleEventData(name, d); } catch (e) { console.warn("[kick] bad event", event, e); }
}
function handleEventData(event, d) {
  switch (event) {
    case "ChatMessageEvent": handleChat(d); break;
    case "MessageDeletedEvent": removeById(d?.message?.id); break;
    case "UserBannedEvent": // bans and timeouts
      if (d?.user?.id) removeByUser("kick:" + d.user.id);
      break;
    case "ChatroomClearEvent": clearPlatform("kick"); break;
    case "SubscriptionEvent":
      sys("sub", d.months > 1 ? `${d.username || "Someone"} subscribed for ${d.months} months!` : `${d.username || "Someone"} just subscribed!`);
      break;
    case "GiftedSubscriptionsEvent": {
      const n = (Array.isArray(d.gifted_usernames) && d.gifted_usernames.length) || 1;
      sys("subgift", `${d.gifter_username || "Anonymous"} gifted ${n} sub${n === 1 ? "" : "s"}!` +
        (+d.gifter_total > n ? ` They've gifted ${d.gifter_total} in the channel.` : ""));
      break;
    }
    case "StreamHostEvent": {
      const v = +d.number_viewers || 0;
      const host = d.host_username || "Someone";
      sys("raid", (v > 0 ? `${host} is hosting with ${v} viewer${v === 1 ? "" : "s"}!` : `${host} is hosting!`) +
        (d.optional_message ? ` "${d.optional_message}"` : ""));
      break;
    }
    case "RewardRedeemedEvent":
      // Like Twitch: only redeems the viewer typed a message with (big channels get dozens of plain ones a minute).
      if (String(d.user_input || "").trim())
        sys("redeem", `${d.username || "Someone"} redeemed ${d.reward_title || "a reward"}`, { noPin: true, ...typed(d.user_id, String(d.user_input).trim()) });
      break;
    case "KicksGifted": {
      const who = d.sender?.username || "Someone";
      const n = +d.gift?.amount || 0;
      const amt = n ? `${n} Kick${n === 1 ? "" : "s"}` : "Kicks";
      sys("kicks", `${who} sent ${amt}${d.gift?.name ? " (" + d.gift.name + ")" : ""}`, { kicks: n, ...(d.message && typed(d.sender?.id, d.message)) });
      break;
    }
    default:
      console.debug("[kick] unhandled event", event, d);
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
    // Keeps trying (the network may not be up yet when OBS starts), except for a channel that doesn't exist.
    info = await retry("kick lookup", () => lookupChannel(config.kick).catch((e) => {
      setStatus("Kick", e.status === 404
        ? `channel "${config.kick}" not found. Check the spelling.`
        : `couldn't look up "${config.kick}" yet. Retrying… (if this keeps happening, add kickchatroom=ID to the URL)`, true);
      throw e;
    }));
    if (!info) return;
  }
  subBadges = (info.subscriberBadges || [])
    .map((b) => ({ months: b.months, src: b.badge_image?.src }))
    .filter((b) => b.src)
    .sort((a, b) => b.months - a.months);
  if (info.userId) stv.loadChannel("kick", info.userId);

  const channels = [`chatrooms.${info.chatroomId}.v2`, `chatroom_${info.chatroomId}`];
  if (info.channelId) channels.push(`channel.${info.channelId}`, `channel_${info.channelId}`);

  if (!/^https?:$/.test(location.protocol)) {
    setStatus("Kick", "Kick chat needs the overlay to be opened from the website, not a local file.", true);
    return;
  }

  let attempt = 0;
  let live = null;     // drops the socket chat is coming from
  let opening = false; // a new connection is being made, or waits to be tried again
  const reconnectLater = () => {
    const wait = Math.min(30000, 1000 * 2 ** attempt++);
    if (!live) setStatus("Kick", `disconnected, retrying in ${Math.round(wait / 1000)}s`);
    opening = true;
    setTimeout(open, wait);
  };

  const open = async () => {
    opening = true;
    if (!live) setStatus("Kick", "connecting…");
    let token;
    try { token = await guestToken(); }
    catch (e) { console.warn("[kick] token failed", e.message); reconnectLater(); return; }

    const ws = new WebSocket(RELAY_WS);
    let refreshTimer = null;
    let nextId = 1;
    const send = (o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
    const firstSubId = 2;
    let lastData = Date.now();
    let closed = false;
    // Kick pings every ~25s. A socket silent for 75s (or never opening) is dead: start a new one.
    const watchdog = setInterval(() => { if (Date.now() - lastData > 75000) finish(); }, 15000);
    const drop = () => {
      closed = true;
      clearTimeout(refreshTimer);
      clearInterval(watchdog);
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
      try { ws.close(); } catch { /* already closed */ }
    };
    // However the socket ends by itself: start a new one, unless its replacement is already on the way.
    const finish = () => {
      if (closed) return;
      drop();
      const wasLive = live === drop;
      if (wasLive) live = null;
      if (wasLive && opening) setStatus("Kick", "disconnected, already reconnecting");
      else reconnectLater();
    };

    ws.onopen = () => {
      send({ id: nextId++, connect: { token, name: "js" } });
      for (const c of channels) send({ id: nextId++, subscribe: { channel: c } });
    };
    ws.onmessage = (ev) => {
      lastData = Date.now();
      for (const line of String(ev.data).split("\n")) {
        const text = line.trim();
        if (!text) continue;
        if (text === "{}") { send({}); continue; } // ping -> pong
        let msg;
        try { msg = JSON.parse(text); } catch { continue; }

        if (msg.error) {
          console.warn("[kick] error", msg.error);
          if (msg.id === 1) setStatus("Kick", "error: " + (msg.error.message || msg.error.code), true);
          if (msg.id === firstSubId) {
            // Connected, but no chat would ever arrive: say so and start over.
            setStatus("Kick", `chat subscription refused (${msg.error.message || msg.error.code}). Retrying…`, true);
            finish();
            return;
          }
          continue;
        }
        if (msg.id === 1 && msg.connect) {
          // Tokens expire (45 minutes, Dec 25). Shortly before, connect again with a fresh one;
          // this socket keeps bringing chat until the new one takes over.
          const ttl = msg.connect.ttl;
          if (ttl) refreshTimer = setTimeout(() => { attempt = 0; open(); }, Math.max(30, ttl - 60) * 1000);
          continue;
        }
        if (msg.id === firstSubId && msg.subscribe) {
          attempt = 0;
          live?.();
          live = drop;
          opening = false;
          setStatus("Kick", "connected to " + (config.kick || info.chatroomId));
          continue;
        }
        // Kick ended the chat subscription but left the socket open: no more chat would come.
        if (msg.push?.unsubscribe && msg.push.channel === channels[0]) { finish(); return; }
        const pub = msg.push?.pub?.data;
        if (pub?.event) {
          let d = pub.data;
          if (typeof d === "string") { try { d = JSON.parse(d); } catch { /* keep string */ } }
          handleEvent(pub.event, d);
        }
      }
    };
    ws.onclose = finish;
    ws.onerror = finish;
  };
  open();
}

export const feedKickEvent = handleEvent;
