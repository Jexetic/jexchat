// BetterTTV and FrankerFaceZ: emotes, modifier emotes and badges. Chatterino Homies: badges.
// Both are Twitch-only services; their global emotes also work in Kick messages.
import { getJSON, retry } from "./net.js";

const BTTV_API = "https://api.betterttv.net/3/cached";
const BTTV_CDN = "https://cdn.betterttv.net/emote";
const FFZ_API = "https://api.frankerfacez.com/v1";

// BTTV draws these on top of the emote before them.
const BTTV_ZERO_WIDTH = new Set(["SoSnowy", "IceCold", "SantaHat", "TopHat", "ReinDeer", "CandyCane", "cvMask", "cvHazmat"]);

// FFZ modifier_flags bits (from FFZ's own API data).
const FFZ_FLAGS = {
  HIDDEN: 1, FLIP_X: 2, FLIP_Y: 4, GROW_X: 8, SLIDE: 16, ARRIVE: 32, LEAVE: 64, SPIN: 128,
  RAINBOW: 2048, HYPER_RED: 4096, HYPER_SHAKE: 8192, CURSED: 16384, JAM: 32768, BOUNCE: 65536,
};
const FLAG_EFFECTS = [
  [FFZ_FLAGS.FLIP_X, "flipx"], [FFZ_FLAGS.FLIP_Y, "flipy"], [FFZ_FLAGS.GROW_X, "wide"],
  [FFZ_FLAGS.SLIDE, "slide"], [FFZ_FLAGS.ARRIVE, "arrive"], [FFZ_FLAGS.LEAVE, "leave"],
  [FFZ_FLAGS.SPIN, "spin"], [FFZ_FLAGS.RAINBOW, "rainbow"], [FFZ_FLAGS.HYPER_RED, "hyper"],
  [FFZ_FLAGS.HYPER_SHAKE, "shake"], [FFZ_FLAGS.CURSED, "cursed"], [FFZ_FLAGS.JAM, "jam"],
  [FFZ_FLAGS.BOUNCE, "bounce"],
];
const effectsFromFlags = (flags) => FLAG_EFFECTS.filter(([bit]) => flags & bit).map(([, name]) => name);

// FFZ-style url maps ({ "1": url, "2": url, "4": url }) -> srcset.
export const srcsetOf = (urls) => Object.entries(urls || {}).map(([k, v]) => `${v} ${k}x`).join(", ");

const bttv = { global: new Map(), channel: new Map() };
const ffz = { global: new Map(), channel: new Map() };
const bttvBadges = new Map(); // twitch user id -> badge
const ffzUserBadges = new Map(); // twitch user id -> [badge]
// Chatterino Homies badges, one map (twitch user id -> badge) per list: a user can have one from each.
const HOMIES_LISTS = ["https://chatterinohomies.com/api/badges/list", "https://itzalex.github.io/badges", "https://itzalex.github.io/badges2"];
const homiesBadges = HOMIES_LISTS.map(() => new Map());
export const ffzRoom = { mod: null, vip: null }; // channel's custom mod / VIP badge images

function bttvEmote(e) {
  const base = `${BTTV_CDN}/${e.id}`;
  return {
    type: "emote", provider: "bttv", id: e.id, name: e.code,
    src: `${base}/1x.webp`, srcset: `${base}/1x.webp 1x, ${base}/2x.webp 2x, ${base}/3x.webp 3x`,
    zw: BTTV_ZERO_WIDTH.has(e.code),
  };
}
function ffzEmote(e) {
  const u = e.animated || e.urls;
  const src = u["1"];
  const em = { type: "emote", provider: "ffz", id: e.id, name: e.name, src, srcset: srcsetOf(u) };
  if (e.modifier) {
    em.modifier = true;
    em.effects = effectsFromFlags(e.modifier_flags || 0);
  }
  return em;
}

function fill(map, list, make) {
  map.clear();
  for (const e of list || []) { const em = make(e); map.set(em.name, em); }
}

// ---------- loading ----------
// Each source keeps trying until it answers (see retry in net.js); a channel without
// BTTV or FFZ (404) is not asked again.
export async function loadThirdPartyGlobal() {
  await Promise.all([
    retry("bttv global", async () => fill(bttv.global, await getJSON(`${BTTV_API}/emotes/global`), bttvEmote)),
    retry("ffz global", async () => {
      const d = await getJSON(`${FFZ_API}/set/global`);
      // Every global set, including the effect sets (ffzSpin, ffzRainbow, …).
      fill(ffz.global, Object.values(d.sets || {}).flatMap((set) => set.emoticons || []), ffzEmote);
    }),
    retry("bttv badges", async () => {
      for (const b of await getJSON(`${BTTV_API}/badges/twitch`)) {
        if (b.badge?.svg) bttvBadges.set(String(b.providerId), { src: b.badge.svg, title: b.badge.description });
      }
    }),
    retry("ffz badges", async () => {
      const d = await getJSON(`${FFZ_API}/badges/ids`);
      const byId = new Map(d.badges.map((b) => [String(b.id), b]));
      for (const [badgeId, users] of Object.entries(d.users || {})) {
        const b = byId.get(badgeId);
        if (!b) continue;
        const badge = { src: b.urls?.["1"] || b.image, srcset: srcsetOf(b.urls), title: b.title, bg: b.color };
        for (const uid of users) {
          const k = String(uid);
          if (!ffzUserBadges.has(k)) ffzUserBadges.set(k, []);
          ffzUserBadges.get(k).push(badge);
        }
      }
    }),
  ]);
  console.log(`[bttv/ffz] ${bttv.global.size} BTTV + ${ffz.global.size} FFZ global emotes, ${bttvBadges.size + ffzUserBadges.size} badge holders`);
}

// Only with homies=1. The first list holds custom badges (one `userId` each), the other
// two hold supporter and staff badges (`users`).
export async function loadHomiesBadges() {
  await Promise.all(HOMIES_LISTS.map((url, i) => retry("homies badges", async () => {
    for (const b of (await getJSON(url)).badges) {
      const badge = { src: b.image1, srcset: srcsetOf({ 1: b.image1, 2: b.image2, 4: b.image3 }), title: b.tooltip };
      for (const uid of b.users || [b.userId]) homiesBadges[i].set(String(uid), badge);
    }
  })));
  console.log(`[homies] ${homiesBadges.reduce((n, m) => n + m.size, 0)} badge holders`);
}

let bttvLoading = null; // one load (with its retries) at a time
function loadBttvChannel(twitchId) {
  return (bttvLoading ||= retry("bttv channel", async () => {
    const d = await getJSON(`${BTTV_API}/users/twitch/${twitchId}`);
    fill(bttv.channel, [...(d.channelEmotes || []), ...(d.sharedEmotes || [])], bttvEmote);
  }).finally(() => { bttvLoading = null; }));
}

export async function loadThirdPartyChannel(twitchId) {
  bttvLive(twitchId);
  await Promise.all([
    loadBttvChannel(twitchId),
    retry("ffz channel", async () => {
      const d = await getJSON(`${FFZ_API}/room/id/${twitchId}`);
      fill(ffz.channel, Object.values(d.sets || {}).flatMap((s) => s.emoticons || []), ffzEmote);
      ffzRoom.mod = d.room?.mod_urls || null;
      ffzRoom.vip = d.room?.vip_badge || null;
    }),
  ]);
  console.log(`[bttv/ffz] ${bttv.channel.size} BTTV + ${ffz.channel.size} FFZ channel emotes`);
}

// BTTV pushes emote changes live. A socket that never opens, or that has been silent for
// 10 minutes (it can stay "open" after a network drop), is replaced.
let bttvSocket = null;
function bttvLive(twitchId) {
  let attempt = 0;
  let opened = false; // connected before: the next time is a reconnect
  const open = () => {
    const ws = (bttvSocket = new WebSocket("wss://sockets.betterttv.net/ws"));
    let lastData = Date.now();
    let closed = false;
    const finish = () => {
      if (closed) return;
      closed = true;
      clearTimeout(openTimer);
      clearInterval(watchdog);
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
      try { ws.close(); } catch { /* already closed */ }
      if (bttvSocket === ws) setTimeout(open, Math.min(60000, 1000 * 2 ** attempt++));
    };
    const openTimer = setTimeout(() => ws.readyState !== 1 && finish(), 15000);
    const watchdog = setInterval(() => { if (Date.now() - lastData > 600000) finish(); }, 60000);
    ws.onopen = () => {
      clearTimeout(openTimer);
      attempt = 0;
      lastData = Date.now();
      ws.send(JSON.stringify({ name: "join_channel", data: { name: `twitch:${twitchId}` } }));
      if (opened) loadBttvChannel(twitchId); // changes made while it was down are lost
      opened = true;
    };
    ws.onmessage = (ev) => {
      lastData = Date.now();
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      const d = msg.data || {};
      if (msg.name === "emote_create" && d.emote) { const e = bttvEmote(d.emote); bttv.channel.set(e.name, e); }
      if (msg.name === "emote_delete") for (const [k, e] of bttv.channel) if (e.id === d.emoteId) bttv.channel.delete(k);
      if (msg.name === "emote_update" && d.emote) {
        for (const [k, e] of bttv.channel) if (e.id === d.emote.id) bttv.channel.delete(k);
        const e = bttvEmote(d.emote); bttv.channel.set(e.name, e);
      }
    };
    ws.onclose = finish;
    ws.onerror = finish;
  };
  // A new channel replaces the old socket rather than adding a second one.
  if (bttvSocket) { const old = bttvSocket; bttvSocket = null; old.onclose = old.onerror = null; try { old.close(); } catch { /* closed */ } }
  open();
}

// ---------- lookups ----------
export const third = {
  channel(word) {
    return bttv.channel.get(word) || ffz.channel.get(word) || null;
  },
  global(word) {
    return bttv.global.get(word) || ffz.global.get(word) || null;
  },
  badges(twitchUserId) {
    if (!twitchUserId) return [];
    const out = [];
    const b = bttvBadges.get(String(twitchUserId));
    if (b) out.push(b);
    for (const f of ffzUserBadges.get(String(twitchUserId)) || []) out.push(f);
    for (const list of homiesBadges) {
      const h = list.get(String(twitchUserId));
      if (h) out.push(h);
    }
    return out;
  },
};
