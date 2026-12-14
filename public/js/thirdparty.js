// BetterTTV and FrankerFaceZ: emotes, modifier emotes and badges.
// Both are Twitch-only services; their global emotes also work in Kick messages.
import { config } from "./config.js";

const BTTV_API = "https://api.betterttv.net/3/cached";
const BTTV_CDN = "https://cdn.betterttv.net/emote";
const FFZ_API = "https://api.frankerfacez.com/v1";

// BTTV draws these on top of the emote before them.
const BTTV_ZERO_WIDTH = new Set(["SoSnowy", "IceCold", "SantaHat", "TopHat", "ReinDeer", "CandyCane", "cvMask", "cvHazmat"]);

// FFZ modifier_flags bits (from FFZ's own API data).
export const FFZ_FLAGS = {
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
export const effectsFromFlags = (flags) => FLAG_EFFECTS.filter(([bit]) => flags & bit).map(([, name]) => name);

const bttv = { global: new Map(), channel: new Map() };
const ffz = { global: new Map(), channel: new Map() };
const bttvBadges = new Map(); // twitch user id -> badge
const ffzUserBadges = new Map(); // twitch user id -> [badge]
export const ffzRoom = { mod: null, vip: null }; // channel's custom mod / VIP badge images

async function getJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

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
  const srcset = Object.entries(u).map(([k, v]) => `${v} ${k}x`).join(", ");
  const em = { type: "emote", provider: "ffz", id: e.id, name: e.name, src, srcset };
  if (e.width > 0 && e.height > 0) em.ar = e.width / e.height;
  if (e.modifier) {
    em.modifier = true;
    em.effects = effectsFromFlags(e.modifier_flags || 0);
    em.hidden = !!((e.modifier_flags || 0) & FFZ_FLAGS.HIDDEN);
  }
  return em;
}

function fill(map, list, make) {
  map.clear();
  for (const e of list || []) { const em = make(e); map.set(em.name, em); }
}

// ---------- loading ----------
export async function loadThirdPartyGlobal() {
  const jobs = [];
  if (config.bttv) jobs.push(getJSON(`${BTTV_API}/emotes/global`).then((l) => fill(bttv.global, l, bttvEmote)));
  if (config.ffz) jobs.push(getJSON(`${FFZ_API}/set/global`).then((d) => {
    // Every global set, including the effect sets (ffzSpin, ffzRainbow, …).
    const list = Object.values(d.sets || {}).flatMap((set) => set.emoticons || []);
    fill(ffz.global, list, ffzEmote);
  }));
  if (config.extBadges) {
    jobs.push(getJSON(`${BTTV_API}/badges/twitch`).then((l) => {
      for (const b of l) if (b.badge?.svg) bttvBadges.set(String(b.providerId), { src: b.badge.svg, title: b.badge.description });
    }));
    jobs.push(getJSON(`${FFZ_API}/badges/ids`).then((d) => {
      const byId = new Map(d.badges.map((b) => [String(b.id), b]));
      for (const [badgeId, users] of Object.entries(d.users || {})) {
        const b = byId.get(badgeId);
        if (!b) continue;
        const badge = {
          src: b.urls?.["1"] || b.image,
          srcset: Object.entries(b.urls || {}).map(([k, v]) => `${v} ${k}x`).join(", "),
          title: b.title, bg: b.color, ffz: true,
        };
        for (const uid of users) {
          const k = String(uid);
          if (!ffzUserBadges.has(k)) ffzUserBadges.set(k, []);
          ffzUserBadges.get(k).push(badge);
        }
      }
    }));
  }
  const results = await Promise.allSettled(jobs);
  for (const r of results) if (r.status === "rejected") console.warn("[bttv/ffz]", r.reason?.message);
  console.log(`[bttv/ffz] ${bttv.global.size} BTTV + ${ffz.global.size} FFZ global emotes, ${bttvBadges.size + ffzUserBadges.size} badge holders`);
}

export async function loadThirdPartyChannel(twitchId) {
  const jobs = [];
  if (config.bttv) {
    jobs.push(getJSON(`${BTTV_API}/users/twitch/${twitchId}`).then((d) => {
      fill(bttv.channel, [...(d.channelEmotes || []), ...(d.sharedEmotes || [])], bttvEmote);
    }));
    bttvLive(twitchId);
  }
  if (config.ffz) {
    jobs.push(getJSON(`${FFZ_API}/room/id/${twitchId}`).then((d) => {
      fill(ffz.channel, Object.values(d.sets || {}).flatMap((s) => s.emoticons || []), ffzEmote);
      ffzRoom.mod = d.room?.mod_urls || null;
      ffzRoom.vip = d.room?.vip_badge || null;
    }));
  }
  const results = await Promise.allSettled(jobs);
  for (const r of results) if (r.status === "rejected") console.warn("[bttv/ffz] channel:", r.reason?.message);
  console.log(`[bttv/ffz] ${bttv.channel.size} BTTV + ${ffz.channel.size} FFZ channel emotes`);
}

// BTTV pushes emote changes live.
function bttvLive(twitchId) {
  let attempt = 0;
  const open = () => {
    const ws = new WebSocket("wss://sockets.betterttv.net/ws");
    ws.onopen = () => {
      attempt = 0;
      ws.send(JSON.stringify({ name: "join_channel", data: { name: `twitch:${twitchId}` } }));
    };
    ws.onmessage = (ev) => {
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
    ws.onclose = () => setTimeout(open, Math.min(60000, 1000 * 2 ** attempt++));
  };
  open();
}

// ---------- lookups ----------
export const third = {
  channel(word) {
    return (config.bttv && bttv.channel.get(word)) || (config.ffz && ffz.channel.get(word)) || null;
  },
  global(word) {
    return (config.bttv && bttv.global.get(word)) || (config.ffz && ffz.global.get(word)) || null;
  },
  badges(twitchUserId) {
    if (!config.extBadges || !twitchUserId) return [];
    const out = [];
    const b = bttvBadges.get(String(twitchUserId));
    if (b) out.push(b);
    for (const f of ffzUserBadges.get(String(twitchUserId)) || []) out.push(f);
    return out;
  },
};
