// Legacy YouTube chat (the `ytlegacy` URL option), read through the site's relay
// (/api/youtube/ws). The relay (workers/youtube/) polls YouTube once per channel and
// pushes new chat here. The default YouTube source is Streamer.bot (youtube.js).
import { addMessage, addSystem, removeById, removeByUser, setStatus } from "./render.js";

const text = (t) => t?.simpleText ?? (t?.runs || []).map((r) => r.text ?? r.emoji?.shortcuts?.[0] ?? "").join("");
const lastThumb = (t) => { const a = t?.thumbnails || []; return a[a.length - 1]?.url || null; };
const absUrl = (u) => (u && u.startsWith("//") ? "https:" + u : u);

// ARGB integer (as YouTube sends colours) -> "r, g, b"
function rgb(n) {
  if (typeof n !== "number") return null;
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

// message.runs -> overlay fragments. Custom channel emojis become emotes;
// standard emoji stay as text so they render like any other emoji.
export function youtubeFragments(runs) {
  const out = [];
  for (const r of Array.isArray(runs) ? runs : []) {
    if (r?.emoji) {
      const e = r.emoji;
      const src = absUrl(lastThumb(e.image));
      if (e.isCustomEmoji && src) out.push({ type: "emote", provider: "youtube", name: e.shortcuts?.[0] || e.emojiId || "emoji", src });
      else out.push({ type: "text", text: e.emojiId || e.shortcuts?.[0] || "" });
    } else if (r?.text != null) {
      out.push({ type: "text", text: String(r.text) });
    }
  }
  return out;
}

function roles(badges) {
  const out = { owner: false, moderator: false, verified: false, member: null };
  for (const b of Array.isArray(badges) ? badges : []) {
    const r = b?.liveChatAuthorBadgeRenderer;
    if (!r) continue;
    const icon = r.icon?.iconType;
    if (icon === "OWNER") out.owner = true;
    else if (icon === "MODERATOR") out.moderator = true;
    else if (icon === "VERIFIED" || icon === "CHECK_CIRCLE_THICK") out.verified = true;
    else if (r.customThumbnail) out.member = { src: absUrl(lastThumb(r.customThumbnail)), title: r.tooltip || "Member" };
  }
  return out;
}

function badgesFor(r) {
  const b = [];
  if (r.owner) b.push({ src: "/img/youtube/owner.svg", title: "Owner" });
  if (r.moderator) b.push({ src: "/img/youtube/moderator.svg", title: "Moderator" });
  if (r.verified) b.push({ src: "/img/youtube/verified.svg", title: "Verified" });
  if (r.member?.src) b.push(r.member);
  return b;
}

// YouTube has no name colours: owner, mods and members get youtube.com's role colours,
// everyone else the overlay's usual stable colour per name.
function colorFor(r) {
  if (r.owner) return "#ffd600";
  if (r.moderator) return "#5e84f1";
  if (r.member) return "#2ba640";
  return null;
}

function author(item) {
  const channelId = item.authorExternalChannelId || "";
  const r = roles(item.authorBadges);
  const name = text(item.authorName).replace(/^@/, "");
  return {
    platform: "youtube",
    id: item.id,
    userKey: channelId ? "youtube:" + channelId : "",
    user: name || "?",
    login: name,
    color: colorFor(r),
    badges: badgesFor(r),
    roles: { sub: !!r.member, vip: false, mod: r.moderator },
  };
}

function handleItem(item) {
  if (item.liveChatTextMessageRenderer) {
    const m = item.liveChatTextMessageRenderer;
    addMessage({ ...author(m), fragments: youtubeFragments(m.message?.runs) });
  } else if (item.liveChatPaidMessageRenderer) {
    const m = item.liveChatPaidMessageRenderer;
    const a = author(m);
    addSystem({
      ...a, kind: "superchat", tint: rgb(m.bodyBackgroundColor ?? m.headerBackgroundColor),
      text: `${a.user} sent a ${text(m.purchaseAmountText)} Super Chat`,
      fragments: youtubeFragments(m.message?.runs),
    });
  } else if (item.liveChatPaidStickerRenderer) {
    const m = item.liveChatPaidStickerRenderer;
    const a = author(m);
    const src = absUrl(lastThumb(m.sticker));
    addSystem({
      ...a, kind: "superchat", tint: rgb(m.backgroundColor ?? m.moneyChipBackgroundColor),
      text: `${a.user} sent a ${text(m.purchaseAmountText)} Super Sticker`,
      topFragments: src ? [{ type: "text", text: " " }, { type: "emote", provider: "youtube", name: "sticker", src }] : null,
    });
  } else if (item.liveChatMembershipItemRenderer) {
    const m = item.liveChatMembershipItemRenderer;
    const a = author(m);
    const header = text(m.headerPrimaryText); // "Member for 6 months" (milestones)
    const sub = text(m.headerSubtext);        // "New member" / "Welcome to …!" / tier name
    const msg = header ? `${a.user}: ${header}${sub ? " (" + sub + ")" : ""}` : `${a.user} became a member${sub && !/^welcome/i.test(sub) ? " (" + sub + ")" : ""}!`;
    addSystem({ ...a, kind: "member", text: msg, fragments: youtubeFragments(m.message?.runs) });
  } else if (item.liveChatSponsorshipsGiftPurchaseAnnouncementRenderer) {
    const m = item.liveChatSponsorshipsGiftPurchaseAnnouncementRenderer;
    const h = m.header?.liveChatSponsorshipsHeaderRenderer || {};
    const a = author({ ...h, id: m.id, authorExternalChannelId: m.authorExternalChannelId });
    addSystem({ ...a, kind: "subgift", text: `${a.user} ${text(h.primaryText) || "gifted memberships"}` });
  }
  // Gift redemptions ("X received a gift membership") are skipped: one per recipient would flood chat.
}

function handleActions(actions) {
  for (const act of Array.isArray(actions) ? actions : []) {
    try {
      const add = act?.addChatItemAction?.item;
      if (add) handleItem(add);
      const replace = act?.replaceChatItemAction;
      if (replace?.replacementItem) { removeById(replace.targetItemId); handleItem(replace.replacementItem); }
      const del = act?.removeChatItemAction?.targetItemId || act?.markChatItemAsDeletedAction?.targetItemId;
      if (del) removeById(del);
      const byAuthor = act?.removeChatItemByAuthorAction?.externalChannelId || act?.markChatItemsByAuthorAsDeletedAction?.externalChannelId;
      if (byAuthor) removeByUser("youtube:" + byAuthor);
    } catch (e) {
      console.warn("[youtube] bad action", act, e);
    }
  }
}

// Relay status -> the overlay's connection notices.
function handleStatus(d, label) {
  switch (d.state) {
    case "live": setStatus("YouTube", "connected to " + label); break;
    case "offline": case "ended": setStatus("YouTube", `connected to ${label}, waiting for a live stream`); break;
    case "notfound": setStatus("YouTube", d.text || `channel "${label}" not found.`, true); break;
    case "nochat": setStatus("YouTube", `${d.text || "this stream has no live chat"}. Checking again in 5 minutes.`, true); break;
    case "notallowed":
      setStatus("YouTube", "this site's YouTube chat only works for its owner's channels.", true);
      break;
    case "error":
      console.warn("[youtube] relay:", d.text);
      setStatus("YouTube", "couldn't reach YouTube yet. Retrying…", true);
      break;
  }
}

const PING_MS = 30000;
const SILENT_MS = 100000; // pings are answered every 30s; this long without anything = dead socket

export function connectYouTubeLegacy(channel) {
  if (!/^https?:$/.test(location.protocol)) {
    setStatus("YouTube", "YouTube chat needs the overlay to be opened from the website, not a local file.", true);
    return;
  }
  const label = channel.startsWith("@") || channel.startsWith("UC") ? channel : "stream " + channel;
  const url = location.origin.replace(/^http/, "ws") + "/api/youtube/ws?channel=" + encodeURIComponent(channel);
  let attempt = 0;
  let refused = false; // the site doesn't allow this channel: don't keep reconnecting

  const open = () => {
    const ws = new WebSocket(url);
    let lastData = Date.now();
    let closed = false;
    const timer = setInterval(() => {
      if (Date.now() - lastData > SILENT_MS) return finish();
      if (ws.readyState === 1) ws.send("ping");
    }, PING_MS);
    // One way out, however the socket ends.
    const finish = () => {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
      try { ws.close(); } catch { /* already closed */ }
      if (refused) return;
      const wait = Math.min(30000, 1000 * 2 ** attempt++);
      setStatus("YouTube", `disconnected, retrying in ${Math.round(wait / 1000)}s`);
      setTimeout(open, wait);
    };
    ws.onopen = () => { lastData = Date.now(); };
    ws.onmessage = (ev) => {
      lastData = Date.now();
      attempt = 0;
      if (ev.data === "pong") return;
      let d;
      try { d = JSON.parse(ev.data); } catch { return; }
      if (d?.type === "actions") handleActions(d.actions);
      else if (d?.type === "status") {
        if (d.state === "notallowed") refused = true;
        handleStatus(d, label);
      }
    };
    ws.onclose = finish;
    ws.onerror = finish;
  };
  open();
}

// Lets the tests and the demo feed chat actions and relay statuses through the real handlers.
export const feedYouTubeActions = handleActions;
export const feedYouTubeStatus = (d, label = "@test") => handleStatus(d, label);
