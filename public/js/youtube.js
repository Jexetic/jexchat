// YouTube live chat, read through the site's relay (/api/youtube/*).
import { config } from "./config.js";
import { addMessage, addSystem, removeById, removeByUser, setStatus } from "./render.js";
import { enqueue } from "./pipeline.js";
import { stv } from "./seventv.js";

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
  for (const r of runs || []) {
    if (r.emoji) {
      const e = r.emoji;
      const src = absUrl(lastThumb(e.image));
      if (e.isCustomEmoji && src) out.push({ type: "emote", provider: "youtube", name: e.shortcuts?.[0] || e.emojiId, src });
      else out.push({ type: "text", text: e.emojiId || e.shortcuts?.[0] || "" });
    } else if (r.text != null) {
      out.push({ type: "text", text: r.text });
    }
  }
  return out;
}

function roles(badges) {
  const out = { owner: false, moderator: false, verified: false, member: null };
  for (const b of badges || []) {
    const r = b.liveChatAuthorBadgeRenderer;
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
  if (r.member) b.push(r.member);
  return b;
}

// YouTube has no name colours, so pick one by role (like youtube.com does), else a stable colour.
function colorFor(r) {
  if (r.owner) return "#ffd600";
  if (r.moderator) return "#5e84f1";
  if (r.member) return "#2ba640";
  return null;
}

function author(item) {
  const channelId = item.authorExternalChannelId || "";
  const r = roles(item.authorBadges);
  return {
    platform: "youtube",
    userKey: channelId ? "youtube:" + channelId : "",
    user: text(item.authorName).replace(/^@/, "") || "?",
    login: text(item.authorName).replace(/^@/, ""),
    color: colorFor(r),
    badges: badgesFor(r),
  };
}

function handleItem(item) {
  if (item.liveChatTextMessageRenderer) {
    const m = item.liveChatTextMessageRenderer;
    const a = author(m);
    enqueue(a.userKey, () => addMessage({ ...a, id: m.id, fragments: youtubeFragments(m.message?.runs) }));
  } else if (item.liveChatPaidMessageRenderer) {
    const m = item.liveChatPaidMessageRenderer;
    const a = author(m);
    enqueue(a.userKey, () => addSystem({
      ...a, id: m.id, kind: "superchat", accent: rgb(m.bodyBackgroundColor ?? m.headerBackgroundColor),
      text: `${a.user} sent a ${text(m.purchaseAmountText)} Super Chat`,
      fragments: youtubeFragments(m.message?.runs),
    }));
  } else if (item.liveChatPaidStickerRenderer) {
    const m = item.liveChatPaidStickerRenderer;
    const a = author(m);
    const src = absUrl(lastThumb(m.sticker));
    enqueue(a.userKey, () => addSystem({
      ...a, id: m.id, kind: "superchat", accent: rgb(m.backgroundColor ?? m.moneyChipBackgroundColor),
      text: `${a.user} sent a ${text(m.purchaseAmountText)} Super Sticker`,
      fragments: src ? [{ type: "emote", provider: "youtube", name: "sticker", src }] : [],
    }));
  } else if (item.liveChatMembershipItemRenderer) {
    const m = item.liveChatMembershipItemRenderer;
    const a = author(m);
    const header = text(m.headerPrimaryText); // "Member for 6 months" (milestones)
    const sub = text(m.headerSubtext);        // "New member" / "Welcome to …!" / tier name
    const msg = header ? `${a.user}: ${header}${sub ? " (" + sub + ")" : ""}` : `${a.user} became a member${sub && !/^welcome/i.test(sub) ? " (" + sub + ")" : ""}!`;
    enqueue(a.userKey, () => addSystem({ ...a, id: m.id, kind: "member", text: msg, fragments: youtubeFragments(m.message?.runs) }));
  } else if (item.liveChatSponsorshipsGiftPurchaseAnnouncementRenderer) {
    const m = item.liveChatSponsorshipsGiftPurchaseAnnouncementRenderer;
    const h = m.header?.liveChatSponsorshipsHeaderRenderer || {};
    const a = author({ ...h, authorExternalChannelId: m.authorExternalChannelId });
    enqueue(a.userKey, () => addSystem({ ...a, id: m.id, kind: "subgift", text: `${a.user} ${text(h.primaryText) || "gifted memberships"}` }));
  }
  // Gift redemptions ("X received a gift membership") are skipped: one per recipient would flood chat.
}

function handleActions(actions) {
  for (const act of actions || []) {
    const add = act.addChatItemAction?.item;
    if (add) handleItem(add);
    const replace = act.replaceChatItemAction;
    if (replace?.replacementItem) { removeById(replace.targetItemId); handleItem(replace.replacementItem); }
    const del = act.removeChatItemAction?.targetItemId || act.markChatItemAsDeletedAction?.targetItemId;
    if (del) removeById(del);
    const byAuthor = act.removeChatItemByAuthorAction?.externalChannelId || act.markChatItemsByAuthorAsDeletedAction?.externalChannelId;
    if (byAuthor) removeByUser("youtube:" + byAuthor);
  }
}

export function connectYouTube(channel) {
  let attempt = 0;
  const label = channel.startsWith("@") || channel.startsWith("UC") ? channel : "stream " + channel;

  const start = async () => {
    setStatus("YouTube", "finding live stream…");
    let info;
    try {
      const res = await fetch(`/api/youtube/start?channel=${encodeURIComponent(channel)}`);
      info = await res.json();
      if (!res.ok) {
        if (info.notFound) { setStatus("YouTube", `channel "${channel}" not found. Check the spelling.`, true); return; }
        if (info.noChat) {
          setStatus("YouTube", `${info.error} Checking again in 5 minutes.`, true);
          setTimeout(start, 300000);
          return;
        }
        if (info.offline) {
          setStatus("YouTube", `${label} isn't live. Checking again in a minute.`);
          setTimeout(start, 60000);
          return;
        }
        throw new Error(info.error || `HTTP ${res.status}`);
      }
    } catch (e) {
      const wait = Math.min(60000, 2000 * 2 ** attempt++);
      setStatus("YouTube", `couldn't connect (${e.message}), retrying in ${Math.round(wait / 1000)}s`, attempt > 3);
      setTimeout(start, wait);
      return;
    }

    if (info.channelId) stv.loadChannel("youtube", info.channelId);
    attempt = 0;
    setStatus("YouTube", "connected to " + label);
    let continuation = info.continuation;
    // YouTube suggests ~10s between polls (its own page also gets pushes). Poll every 2s
    // so messages show quickly: about 1,800 relay requests per hour of stream.
    const POLL_MS = 2000;
    let failures = 0;
    let skip = !!info.skipFirst;

    const poll = async () => {
      try {
        const res = await fetch("/api/youtube/chat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ continuation, clientVersion: info.clientVersion }),
        });
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
        if (d.ended) {
          setStatus("YouTube", "stream ended. Waiting for the next one.");
          setTimeout(start, 30000);
          return;
        }
        failures = 0;
        continuation = d.continuation;
        if (skip) skip = false; // recent history from before the overlay connected
        else handleActions(d.actions);
        setStatus("YouTube", "connected to " + label);
      } catch (e) {
        if (++failures >= 5) { setTimeout(start, 5000); return; }
        console.warn("[youtube] poll failed", e.message);
        setTimeout(poll, 5000);
        return;
      }
      setTimeout(poll, POLL_MS);
    };
    poll();
  };
  start();
}

// Lets the tests feed chat actions through the real handlers.
export const feedYouTubeActions = handleActions;
