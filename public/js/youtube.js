// YouTube live chat through Streamer.bot: Streamer.bot (running on the streaming PC)
// reads YouTube chat itself, and the overlay subscribes to its YouTube events over
// Streamer.bot's local WebSocket server (Servers/Clients → WebSocket Server).
import { cleanName } from "./filter.js";
import { addMessage, addSystem, nameReward, notice, removeById, removeByUser, setStatus } from "./render.js";

// The Streamer.bot events the overlay shows.
const EVENTS = ["Message", "MessageDeleted", "UserBanned", "UserTimedout", "SuperChat", "SuperSticker",
  "NewSponsor", "MemberMileStone", "MembershipGift"];

// YouTube's Super Chat colours by tier (1 = lowest amount), as "r, g, b".
const TIERS = ["30, 136, 229", "0, 229, 255", "29, 233, 182", "255, 202, 40", "245, 124, 0", "233, 30, 99", "230, 33, 23"];
const tierTint = (t) => TIERS[Math.min(TIERS.length, Math.max(1, Number(t) || 1)) - 1];

// Streamer.bot's message parts -> overlay fragments. YouTube's own emojis become emotes;
// 7TV/BTTV/FFZ parts go back to text so the overlay's own emote handling (zero-width,
// modifiers, personal sets) does them like on Twitch and Kick.
const THIRD_PARTY = /7tv|seventv|bttv|betterttv|ffz|frankerfacez/i;
export function youtubeFragments(parts, message) {
  if (!Array.isArray(parts) || !parts.length) return message ? [{ type: "text", text: String(message) }] : [];
  const out = [];
  for (const p of parts) {
    if (!p) continue;
    if (p.type === "emote" && p.imageUrl && !THIRD_PARTY.test(p.source || "")) {
      out.push({ type: "emote", provider: "youtube", name: p.text || "emoji", src: p.imageUrl });
    } else if (p.text != null) {
      out.push({ type: "text", text: String(p.text) });
    }
  }
  return out;
}

// YouTube has no name colours: owner, mods and members get youtube.com's role colours,
// everyone else the overlay's usual stable colour per name.
function colorFor(u) {
  if (u.isOwner) return "#ffd600";
  if (u.isModerator) return "#5e84f1";
  if (u.isSponsor) return "#2ba640";
  return null;
}

function author(d) {
  const u = d.user || {};
  const name = String(u.name || u.login || "").replace(/^@/, "");
  return {
    platform: "youtube",
    id: d.eventId || undefined,
    userKey: u.id ? "youtube:" + u.id : "",
    user: name || "?",
    login: name,
    color: colorFor(u),
    roles: { sub: !!u.isSponsor, vip: false, mod: !!u.isModerator, owner: !!u.isOwner },
  };
}

const text = (s) => (s ? [{ type: "text", text: String(s) }] : null);

function handleEvent(type, d) {
  if (!d || typeof d !== "object") return;
  switch (type) {
    case "Message": {
      const fragments = youtubeFragments(d.parts, d.message);
      if (fragments.length) addMessage({ ...author(d), fragments });
      break;
    }
    case "MessageDeleted": {
      const id = d.messageId || d.targetMessageId || d.deletedMessageId;
      if (id) removeById(id);
      break;
    }
    case "UserBanned": case "UserTimedout":
      if (d.targetUser?.id) removeByUser("youtube:" + d.targetUser.id);
      break;
    case "SuperChat": {
      const a = author(d);
      addSystem({ ...a, kind: "superchat", tint: tierTint(d.tier), text: `${a.user} sent a ${d.amount || ""} Super Chat`, fragments: text(d.message) });
      break;
    }
    case "SuperSticker": {
      const a = author(d);
      const src = d.sticker?.imageUrl;
      addSystem({
        ...a, kind: "superchat", tint: tierTint(d.tier), text: `${a.user} sent a ${d.amount || ""} Super Sticker`,
        topFragments: src ? [{ type: "text", text: " " }, { type: "emote", provider: "youtube", name: "sticker", src }] : null,
      });
      break;
    }
    case "NewSponsor": {
      const a = author(d);
      const level = d.levelName ? ` (${d.levelName})` : "";
      addSystem({ ...a, kind: "member", text: d.isUpgrade ? `${a.user} upgraded their membership${level}!` : `${a.user} became a member${level}!` });
      break;
    }
    case "MemberMileStone": {
      const a = author(d);
      const level = d.levelName ? ` (${d.levelName})` : "";
      addSystem({ ...a, kind: "member", text: `${a.user}: Member for ${d.months} months${level}`, fragments: text(d.message) });
      break;
    }
    case "MembershipGift": {
      const a = author(d);
      const n = Number(d.count) || 1;
      addSystem({ ...a, kind: "subgift", text: `${a.user} gifted ${n} ${d.tier ? d.tier + " " : ""}membership${n === 1 ? "" : "s"}` });
      break;
    }
    // Gift redemptions ("X received a gift membership") are skipped: one per recipient would flood chat.
  }
}

// System messages from Streamer.bot actions: CPH.WebsocketBroadcastJson (or the
// WebSocket Server Broadcast sub-action) with {"jexchat": "system", "text": "..."} arrives
// as a General.Custom event. Other tools' broadcasts lack the "jexchat" key and are ignored.
function handleCustom(d) {
  if (typeof d === "string") { try { d = JSON.parse(d); } catch { return; } }
  if (d?.jexchat !== "system" || d.text == null || !String(d.text).trim()) return;
  // Styled like connection notices (Tyler, Dec 18). Only the swear filter: hidelinks is for viewers' links.
  notice("streamerbot", cleanName(String(d.text)));
}

// A new follower, from Streamer.bot's Twitch or Kick connection (chat doesn't carry follows).
// Twitch names them in `targetUser`, Kick in `user`; the npm client's types say flat user_… fields.
// Without a name there's no alert. The id is per person, so following again isn't a second alert,
// except for Streamer.bot's Twitch test events.
function handleFollow(source, d) {
  const u = d?.targetUser || d?.user || { id: d?.user_id, name: d?.user_name, login: d?.user_login };
  const name = u.name || u.login;
  if (!name) return console.warn("[streamer.bot] follow without a name", d);
  const platform = source.toLowerCase();
  addSystem({ platform, kind: "follow", id: d.isTest ? "" : `follow-${platform}-${u.id || name}`, user: name, text: `${name} is now following!` });
}

// Polls and predictions (alerts overlay only). Streamer.bot doesn't document the Twitch payloads: the
// fields are from its npm client's types. YouTube's polls (`question`, `options`) are in its docs.
// Votes coming in (…Updated) are left out: they would flood the alerts. A poll ended early is
// "terminated" on Twitch; an archived one was taken down, so it gets no result.
const POLL_EVENTS = { Twitch: ["PollCreated", "PollCompleted", "PollTerminated"], YouTube: ["PollStarted", "PollClosed"] };
const PREDICTION_EVENTS = ["PredictionCreated", "PredictionLocked", "PredictionCompleted", "PredictionCanceled"];

const count = (v) => Math.max(0, Number(v) || 0);
const sum = (list, key) => list.reduce((t, o) => t + o[key], 0);
const plural = (n, word) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
const names = (list) => list.map((o) => o.name).join(" · ");

function handlePoll(source, type, d) {
  const title = d?.title || d?.question;
  if (!title) return console.warn("[streamer.bot] poll without a title", type, d);
  const platform = source.toLowerCase();
  const choices = (d.choices || d.options || []).filter(Boolean)
    .map((c) => ({ name: c.title || c.text || "", votes: count(c.votes) })).filter((c) => c.name);
  const start = type === "PollCreated" || type === "PollStarted";
  const id = d.id || d.eventId;
  const alert = { platform, id: id && !d.isTest ? `poll-${platform}-${id}-${start ? "start" : "end"}` : "" };
  if (start) return addSystem({ ...alert, kind: "pollstart", text: `Poll started: ${title}`, detail: names(choices) });
  if (!choices.length) return addSystem({ ...alert, kind: "pollend", text: `Poll ended: ${title}` });
  const total = sum(choices, "votes");
  const top = Math.max(...choices.map((c) => c.votes));
  const best = choices.filter((c) => c.votes === top);
  const share = `${Math.round((top / total) * 100)}%`;
  const result = !total ? "no votes"
    : best.length > 1 ? `tie between ${best.map((c) => c.name).join(" and ")} (${share} each)`
    : `${best[0].name} won with ${share} of ${plural(total, "vote")}`;
  addSystem({ ...alert, kind: "pollend", text: `Poll ended: ${result}`, detail: title });
}

function handlePrediction(type, d) {
  const title = d?.title;
  if (!title) return console.warn("[streamer.bot] prediction without a title", type, d);
  const step = type.replace("Prediction", "").toLowerCase();
  const outcomes = (d.outcomes || []).filter(Boolean)
    .map((o) => ({ id: o.id, name: o.title || "", users: count(o.users), points: count(o.channel_points) })).filter((o) => o.name);
  const total = sum(outcomes, "points");
  const alert = { platform: "twitch", kind: "prediction" + step, id: d.id && !d.isTest ? `prediction-${d.id}-${step}` : "" };
  if (step === "created") return addSystem({ ...alert, text: `Prediction started: ${title}`, detail: names(outcomes) });
  if (step === "canceled") return addSystem({ ...alert, text: `Prediction canceled: ${title}`, detail: "Points are refunded" });
  if (step === "locked") {
    const shares = outcomes.map((o) => `${o.name} ${Math.round((o.points / total) * 100)}%`).join(" · ");
    return addSystem({ ...alert, text: `Prediction locked: ${title}`, detail: total ? `${plural(total, "point")} in play · ${shares}` : names(outcomes) });
  }
  const winId = d.winning_outcome_id || d.winning_outcome?.id;
  const won = outcomes.find((o) => o.id === winId);
  const winner = won?.name || d.winning_outcome?.title;
  if (!winner) return console.warn("[streamer.bot] prediction result without a winner", d);
  const paid = won?.users && total ? ` · ${plural(total, "point")} to ${plural(won.users, "viewer")}` : "";
  addSystem({ ...alert, text: `Prediction result: ${winner} wins!`, detail: title + paid });
}

// Streamer.bot's WebSocket server: "host:port" from the URL, default 127.0.0.1:8080.
// `youtube` subscribes to YouTube chat, `system` to system messages and `rewards`
// to the names of Twitch channel point rewards (both chat overlay only).
// `follows` lists the platforms ("Twitch", "Kick") to get new followers from, `polls` those
// ("Twitch", "YouTube") to get polls from; `predictions` is Twitch's (all alerts overlay only).
export function connectYouTube(addr, { youtube = true, system = false, rewards = false, follows = [], polls = [], predictions = false } = {}) {
  const events = {};
  if (youtube) events.YouTube = [...EVENTS];
  if (system) events.General = ["Custom"];
  if (rewards) events.Twitch = ["RewardRedemption"];
  for (const source of follows) (events[source] ||= []).push("Follow");
  for (const source of polls) (events[source] ||= []).push(...POLL_EVENTS[source]);
  if (predictions) (events.Twitch ||= []).push(...PREDICTION_EVENTS);
  const url = "ws://" + addr + "/";
  let attempt = 0;
  let refused = false; // the server wants a password: retrying won't help

  const open = () => {
    let ws;
    try { ws = new WebSocket(url); } catch {
      setStatus("Streamer.bot", `"${addr}" isn't a valid address. Check streamerbot= in the URL.`, true);
      return;
    }
    let closed = false;
    const finish = () => {
      if (closed) return;
      closed = true;
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
      try { ws.close(); } catch { /* already closed */ }
      if (refused) return;
      const wait = Math.min(30000, 1000 * 2 ** attempt++);
      setStatus("Streamer.bot", `disconnected, retrying in ${Math.round(wait / 1000)}s`);
      setTimeout(open, wait);
    };
    ws.onopen = () => {
      ws.send(JSON.stringify({ request: "Subscribe", id: "jexchat", events }));
    };
    ws.onmessage = (ev) => {
      let d;
      try { d = JSON.parse(ev.data); } catch { return; }
      if (!d || typeof d !== "object") return;
      try {
        if (d.request === "Hello" && d.authentication) {
          refused = true;
          setStatus("Streamer.bot", "its WebSocket server asks for a password. Turn off its authentication.", true);
          finish();
        } else if (d.id === "jexchat") {
          if (d.status === "ok") { attempt = 0; setStatus("Streamer.bot", "connected to " + addr); }
          else setStatus("Streamer.bot", "refused the subscription: " + (d.error || "unknown error"), true);
        } else if (polls.includes(d.event?.source) && POLL_EVENTS[d.event.source].includes(d.event.type)) {
          handlePoll(d.event.source, d.event.type, d.data);
        } else if (predictions && d.event?.source === "Twitch" && PREDICTION_EVENTS.includes(d.event.type)) {
          handlePrediction(d.event.type, d.data);
        } else if (d.event?.source === "YouTube") {
          if (youtube) handleEvent(d.event.type, d.data);
        } else if (system && d.event?.source === "General" && d.event.type === "Custom") {
          handleCustom(d.data);
        } else if (rewards && d.event?.source === "Twitch" && d.event.type === "RewardRedemption") {
          // Only names the redeems Twitch chat already shows; who redeemed always comes from chat.
          nameReward(d.data?.reward?.id, d.data?.reward?.title);
        } else if (d.event?.type === "Follow" && follows.includes(d.event.source)) {
          handleFollow(d.event.source, d.data);
        }
      } catch (e) {
        console.warn("[youtube] bad event", d, e);
      }
    };
    ws.onclose = finish;
    ws.onerror = finish;
  };
  open();
}

// Lets the tests and the demo feed Streamer.bot events through the real handler.
export const feedYouTubeEvent = (type, data) => handleEvent(type, data);
export const feedStreamerbotFollow = (source, data) => handleFollow(source, data);
export const feedStreamerbotPoll = (source, type, data) => handlePoll(source, type, data);
export const feedStreamerbotPrediction = (type, data) => handlePrediction(type, data);
export const feedStreamerbotCustom = (data) => handleCustom(data);
