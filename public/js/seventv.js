// 7TV: global, channel and personal emotes, zero-width emotes, paints, badges,
// and live updates through the 7TV EventAPI.
import { getJSON, retry } from "./net.js";

const V3 = "https://7tv.io/v3";
const GQL3 = "https://7tv.io/v3/gql";
const GQL4 = "https://7tv.io/v4/gql";
const EVENTS = "wss://events.7tv.io/v3";
const CDN = "https://cdn.7tv.app";

const PLATFORM = { twitch: "TWITCH", kick: "KICK" };

// ---------- emote maps ----------
const globalEmotes = new Map();                       // name -> emote
const channelEmotes = { twitch: new Map(), kick: new Map() };
const channelSet = { twitch: null, kick: null };     // emote set id per platform
const channelUser = { twitch: null, kick: null };    // 7TV user id per platform
const channelPlatformId = { twitch: null, kick: null };
const setOwner = new Map();                          // emote set id -> Map to update

const listeners = new Set(); // called with a user key when cosmetics change
export const onUserChange = (fn) => listeners.add(fn);
const notify = (key) => listeners.forEach((fn) => fn(key));

// Called with { kind: "added" | "renamed", platform, emote, oldName?, actor } when the
// channel's 7TV set gains an emote or renames one.
const changeListeners = new Set();
export const onChannelEmoteChange = (fn) => changeListeners.add(fn);
const announced = new Map(); // "set:emote" -> time, so one change is announced once

function urls(base) {
  return {
    src: `${base}/1x.webp`,
    srcset: `${base}/1x.webp 1x, ${base}/2x.webp 2x, ${base}/3x.webp 3x, ${base}/4x.webp 4x`,
  };
}

// v3 "active emote" object -> our emote
function fromV3(e) {
  const host = e.data?.host?.url;
  const base = host ? (host.startsWith("//") ? "https:" + host : host) : `${CDN}/emote/${e.id}`;
  return {
    type: "emote",
    provider: "7tv",
    id: e.id,
    name: e.name,
    zw: !!((e.flags ?? 0) & 1) || !!((e.data?.flags ?? 0) & 256),
    ...urls(base),
  };
}
// v4 EmoteSetEmote -> our emote
function fromV4(item) {
  return {
    type: "emote",
    provider: "7tv",
    id: item.emote.id,
    name: item.alias || item.emote.defaultName,
    zw: !!item.flags?.zeroWidth || !!item.emote.flags?.defaultZeroWidth,
    ...urls(`${CDN}/emote/${item.emote.id}`),
  };
}

function fillMap(map, emotes, from) {
  map.clear();
  for (const e of emotes || []) {
    const em = from(e);
    if (em.name) map.set(em.name, em);
  }
}

const gql = (url, query) =>
  getJSON(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query }) });

// ---------- loading ----------
// Both keep trying until 7TV answers (see retry in net.js).
function loadGlobal() {
  return retry("7tv global", async () => {
    const set = await getJSON(`${V3}/emote-sets/global`);
    fillMap(globalEmotes, set.emotes, fromV3);
    setOwner.set(set.id, globalEmotes);
    events.sub("emote_set.update", { object_id: set.id });
    console.log(`[7tv] ${globalEmotes.size} global emotes`);
  });
}

const channelLoading = { twitch: false, kick: false };
async function loadChannel(platform, platformUserId) {
  if (!platformUserId) return;
  channelPlatformId[platform] = String(platformUserId);
  const ctx = { ctx: "channel", platform: PLATFORM[platform], id: String(platformUserId) };
  events.sub("cosmetic.*", ctx);
  events.sub("entitlement.*", ctx);
  if (channelLoading[platform]) return; // already loading (or retrying): that load gets the latest set
  channelLoading[platform] = true;
  try {
    await retry(`7tv ${platform} channel`, () => fetchChannel(platform));
  } finally {
    channelLoading[platform] = false;
  }
}
async function fetchChannel(platform) {
  const platformUserId = channelPlatformId[platform];
  const data = await getJSON(`${V3}/users/${platform}/${platformUserId}`);
  const set = data.emote_set;
  if (channelSet[platform]) setOwner.delete(channelSet[platform]);
  fillMap(channelEmotes[platform], set?.emotes, fromV3);
  channelSet[platform] = set?.id || null;
  if (set?.id) {
    setOwner.set(set.id, channelEmotes[platform]);
    events.sub("emote_set.update", { object_id: set.id });
  }
  if (data.user?.id && channelUser[platform] !== data.user.id) {
    channelUser[platform] = data.user.id;
    events.sub("user.update", { object_id: data.user.id });
  }
  console.log(`[7tv] ${channelEmotes[platform].size} ${platform} channel emotes`);
}

// ---------- users & cosmetics ----------
// key "twitch:123" -> { paintId, badgeId, personal: Map, seen, retryAt }
const users = new Map();
const paints = new Map();
const badges = new Map();
let queue = [];
let flushTimer = null;
const wanted = new Set();   // cosmetic ids we still need definitions for
let cosTimer = null;

// Over a long, busy stream the overlay mustn't keep growing: users who haven't
// chatted for a while are forgotten (and looked up again if they come back),
// and live updates are followed for at most PERSONAL_MAX personal emote sets.
const PERSONAL_MAX = 200;
const FORGET_AFTER = 30 * 60 * 1000;
const personalSubs = new Map(); // personal emote set id -> user key

function forget(key) {
  const u = users.get(key);
  if (!u) return;
  if (u.personalSetId) {
    events.unsub("emote_set.update", { object_id: u.personalSetId });
    setOwner.delete(u.personalSetId);
    personalSubs.delete(u.personalSetId);
  }
  users.delete(key);
}
function followPersonal(key, u, setId) {
  if (personalSubs.has(setId)) return;
  if (personalSubs.size >= PERSONAL_MAX) {
    // Make room: drop the user who chatted longest ago.
    let oldest = null;
    for (const k of personalSubs.values()) {
      if (k !== key && (!oldest || (users.get(k)?.seen || 0) < (users.get(oldest)?.seen || 0))) oldest = k;
    }
    if (oldest) forget(oldest);
  }
  u.personalSetId = setId;
  personalSubs.set(setId, key);
  events.sub("emote_set.update", { object_id: setId });
}
setInterval(() => {
  const cutoff = Date.now() - FORGET_AFTER;
  for (const [key, u] of users) if ((u.seen || 0) < cutoff) forget(key);
}, 5 * 60 * 1000);

// Starts the 7TV lookup for a chatter (once; again later if the lookup failed).
export function ensureUser(key) {
  // 7TV only looks up Twitch and Kick accounts (YouTube is an "invalid platform" and would break the batch).
  if (!key || !PLATFORM[String(key).split(":")[0]]) return;
  let u = users.get(key);
  if (u) {
    u.seen = Date.now();
    if (!u.retryAt || Date.now() < u.retryAt) return;
    u.retryAt = 0; // the last lookup failed: try again now they're chatting
  } else {
    u = { paintId: null, badgeId: null, personal: null, seen: Date.now(), retryAt: 0 };
    users.set(key, u);
  }
  queue.push(key);
  if (!flushTimer) flushTimer = setTimeout(flushUsers, LOOKUP_WAIT);
}
const RETRY_LOOKUP = 60000; // a failed lookup is tried again on the chatter's next message after this

// New chatters are looked up in batches, so a raid doesn't flood 7TV.
const LOOKUP_BATCH = 50;
const LOOKUP_WAIT = 250; // ms

async function flushUsers() {
  flushTimer = null;
  const batch = queue.splice(0, LOOKUP_BATCH);
  if (queue.length) flushTimer = setTimeout(flushUsers, LOOKUP_WAIT);
  if (!batch.length) return;

  const personal = "personalEmoteSet{id emotes(page:1,perPage:1000){items{alias flags{zeroWidth} emote{id defaultName flags{defaultZeroWidth}}}}}";
  const parts = batch.map((key, i) => {
    const [platform, id] = key.split(":");
    return `u${i}:userByConnection(platform:${PLATFORM[platform]},platformId:${JSON.stringify(id)}){id style{activePaintId activeBadgeId} ${personal}}`;
  });
  let data = null;
  try {
    const res = await gql(GQL4, `{users{${parts.join(" ")}}}`);
    data = res.data?.users || null;
    if (!data) throw new Error(res.errors?.[0]?.message || "no data");
  } catch (e) {
    console.warn("[7tv] user lookup failed", e);
  }
  batch.forEach((key, i) => {
    const u = users.get(key);
    if (!u) return; // forgotten while the lookup ran
    if (!data) { u.retryAt = Date.now() + RETRY_LOOKUP; return; }
    const r = data["u" + i];
    if (r) {
      u.paintId = r.style?.activePaintId || null;
      u.badgeId = r.style?.activeBadgeId || null;
      const items = r.personalEmoteSet?.emotes?.items;
      if (items?.length) {
        u.personal = new Map();
        fillMap(u.personal, items, fromV4);
        setOwner.set(r.personalEmoteSet.id, u.personal);
        followPersonal(key, u, r.personalEmoteSet.id);
      }
      if (u.paintId && !paints.has(u.paintId)) wanted.add(u.paintId);
      if (u.badgeId && !badges.has(u.badgeId)) wanted.add(u.badgeId);
    }
  });
  if (!data) return;
  const loaded = wanted.size ? await loadCosmetics() : new Set();
  const redraw = new Set(batch.filter((key) => users.has(key)));
  // Anyone else wearing a paint or badge that only loaded now (an earlier load failed).
  for (const [key, u] of users) if (loaded.has(u.paintId) || loaded.has(u.badgeId)) redraw.add(key);
  redraw.forEach(notify);
}

async function loadCosmetics() {
  const ids = [...wanted];
  wanted.clear();
  const loaded = new Set();
  try {
    const res = await gql(
      GQL3,
      `{cosmetics(list:${JSON.stringify(ids)}){paints{id name function color angle shape image_url repeat stops{at color} shadows{x_offset y_offset radius color}} badges{id name tooltip host{url files{name format}}}}}`
    );
    for (const p of res.data?.cosmetics?.paints || []) { paints.set(p.id, p); loaded.add(p.id); }
    for (const b of res.data?.cosmetics?.badges || []) { badges.set(b.id, b); loaded.add(b.id); }
  } catch (e) {
    console.warn("[7tv] cosmetics failed", e);
    for (const id of ids) wanted.add(id); // asked for again with the next lookup
  }
  return loaded;
}
function needCosmetic(id) {
  if (!id || paints.has(id) || badges.has(id)) return;
  wanted.add(id);
  clearTimeout(cosTimer);
  cosTimer = setTimeout(async () => {
    const loaded = await loadCosmetics();
    // Only the chatters wearing a newly loaded paint or badge need redrawing.
    for (const [key, u] of users) if (loaded.has(u.paintId) || loaded.has(u.badgeId)) notify(key);
  }, 200);
}

function badgeInfo(b) {
  if (!b) return null;
  const host = b.host?.url || `//cdn.7tv.app/badge/${b.id}`;
  const base = host.startsWith("//") ? "https:" + host : host;
  return { src: `${base}/1x.webp`, srcset: `${base}/1x.webp 1x, ${base}/2x.webp 2x, ${base}/3x.webp 3x`, title: b.tooltip || b.name };
}

export const stv = {
  // For tests: how many users and followed personal sets are held.
  stats: () => ({ users: users.size, personal: personalSubs.size }),
  hasPersonal(key) {
    return !!users.get(key)?.personal?.size;
  },

  cosmeticsFor(key) {
    const u = users.get(key);
    if (!u) return {};
    return { paint: paints.get(u.paintId) || null, badge: badgeInfo(badges.get(u.badgeId)) };
  },

  // 7TV paint -> CSS for a text-clipped name.
  paintStyle(p) {
    const color = (c) => {
      if (c == null) return "transparent";
      const n = c >>> 0;
      return `rgba(${(n >>> 24) & 255},${(n >>> 16) & 255},${(n >>> 8) & 255},${((n & 255) / 255).toFixed(3)})`;
    };
    const stops = (p.stops || []).map((s) => `${color(s.color)} ${(s.at * 100).toFixed(1)}%`).join(", ");
    let bg = null;
    let size = "";
    if (p.function === "LINEAR_GRADIENT" && stops) {
      bg = `${p.repeat ? "repeating-" : ""}linear-gradient(${p.angle || 0}deg, ${stops})`;
    } else if (p.function === "RADIAL_GRADIENT" && stops) {
      bg = `${p.repeat ? "repeating-" : ""}radial-gradient(${p.shape || "circle"}, ${stops})`;
    } else if (p.function === "URL" && p.image_url) {
      bg = `url("${p.image_url}")`;
      size = "cover";
    }
    if (!bg) return null;
    const filter = (p.shadows || [])
      .map((s) => `drop-shadow(${s.x_offset}px ${s.y_offset}px ${s.radius}px ${color(s.color)})`)
      .join(" ");
    // Solid base colour under the paint, if the paint has one.
    if (p.color != null) bg = `${bg}, linear-gradient(${color(p.color)}, ${color(p.color)})`;
    return { backgroundImage: bg, backgroundSize: size, filter };
  },

  // 7TV emote lookups, by tier, for the shared tokenizer.
  personal(word, userKey) {
    return users.get(userKey)?.personal?.get(word) || null;
  },
  channel(word, platform) {
    return channelEmotes[platform]?.get(word) || null;
  },
  global(word) {
    return globalEmotes.get(word) || null;
  },

  // Lets the demo page give a fake user a real paint and badge.
  async demoUser(key, paintId, badgeId, emotes = []) {
    const personal = new Map();
    for (const e of emotes) personal.set(e.name, { type: "emote", provider: "7tv", id: e.id, name: e.name, zw: !!e.zw, ...urls(`${CDN}/emote/${e.id}`) });
    users.set(key, { paintId, badgeId, personal, seen: Date.now(), retryAt: 0 });
    if (paintId) wanted.add(paintId);
    if (badgeId) wanted.add(badgeId);
    await loadCosmetics();
    notify(key);
  },

  loadGlobal,
  loadChannel,
  ensureUser,
};

// ---------- EventAPI ----------
const events = (() => {
  const subs = new Map(); // json -> {type, condition}
  let ws = null;
  let ready = false;
  let attempt = 0;
  let everReady = false; // a hello seen before: the next one is a reconnect

  function send(type, condition) {
    if (ws && ready) ws.send(JSON.stringify({ op: 35, d: { type, condition } }));
  }
  function connect() {
    const sock = (ws = new WebSocket(EVENTS));
    let lastData = Date.now();
    let beat = 30000; // 7TV's heartbeat interval, from its hello
    let closed = false;
    // A socket that goes quiet for three heartbeats (or never opens) is dead: start a new one.
    const watchdog = setInterval(() => { if (Date.now() - lastData > beat * 3) finish({ code: 0 }); }, 10000);
    const finish = (ev) => {
      if (closed) return;
      closed = true;
      clearInterval(watchdog);
      sock.onmessage = sock.onclose = sock.onerror = null;
      try { sock.close(); } catch { /* already closed */ }
      if (ws === sock) ready = false;
      const wait = ev?.code === 4007 ? 300000 : Math.min(60000, 1000 * 2 ** attempt++);
      console.log(`[7tv events] socket closed (code ${ev?.code ?? "?"}), reconnecting in ${Math.round(wait / 1000)}s`);
      setTimeout(connect, wait + Math.random() * 1000);
    };
    ws.onmessage = (ev) => {
      lastData = Date.now();
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.op === 1) {
        if (msg.d?.heartbeat_interval > 0) beat = msg.d.heartbeat_interval;
        ready = true;
        attempt = 0;
        for (const s of subs.values()) send(s.type, s.condition);
        if (everReady) {
          // Updates sent while the socket was down are lost: reload the channel emote sets.
          console.log("[7tv events] reconnected, reloading channel emotes");
          for (const p of ["twitch", "kick"]) if (channelPlatformId[p]) loadChannel(p, channelPlatformId[p]);
        }
        everReady = true;
      } else if (msg.op === 0) {
        try { handle(msg.d?.type, msg.d?.body || {}); } catch (e) { console.warn("[7tv events] bad event", e); }
      } else if (msg.op === 4) {
        finish({ code: 0 });
      } else if (msg.op === 6) {
        console.warn("[7tv events] error", msg.d);
      }
    };
    ws.onclose = finish;
    ws.onerror = () => finish({ code: 0 });
  }
  setTimeout(connect, 0);

  return {
    sub(type, condition) {
      const k = JSON.stringify([type, condition]);
      if (subs.has(k)) return;
      subs.set(k, { type, condition });
      send(type, condition);
    },
    unsub(type, condition) {
      const k = JSON.stringify([type, condition]);
      if (!subs.delete(k)) return;
      if (ws && ready) ws.send(JSON.stringify({ op: 36, d: { type, condition } }));
    },
  };
})();

function keyForConnections(conns) {
  const keys = [];
  for (const c of conns || []) {
    const p = c.platform === "TWITCH" ? "twitch" : c.platform === "KICK" ? "kick" : null;
    if (p) keys.push(`${p}:${c.id}`);
  }
  return keys;
}

function handle(type, body) {
  switch (type) {
    case "emote_set.update": {
      // Twitch and Kick can share one 7TV set, so update every map that follows it.
      const maps = new Set();
      if (setOwner.get(body.id)) maps.add(setOwner.get(body.id));
      const channelOf = ["twitch", "kick"].filter((p) => channelSet[p] === body.id);
      for (const p of channelOf) maps.add(channelEmotes[p]);
      if (!maps.size) return;
      for (const map of maps) {
        for (const f of body.pushed || []) if (f.key === "emotes" && f.value) { const e = fromV3(f.value); map.set(e.name, e); }
        for (const f of body.pulled || []) if (f.key === "emotes" && f.old_value) map.delete(f.old_value.name);
        for (const f of body.updated || []) {
          if (f.key !== "emotes") continue;
          if (f.old_value) map.delete(f.old_value.name);
          if (f.value) { const e = fromV3(f.value); map.set(e.name, e); }
        }
      }
      if (channelOf.length) {
        const actor = body.actor?.display_name || body.actor?.username || "";
        const changes = [];
        for (const f of body.pushed || []) if (f.key === "emotes" && f.value) changes.push({ kind: "added", value: f.value });
        for (const f of body.updated || []) {
          if (f.key === "emotes" && f.value && f.old_value && f.old_value.name !== f.value.name) {
            changes.push({ kind: "renamed", value: f.value, oldName: f.old_value.name });
          }
        }
        for (const c of changes) {
          const key = `${body.id}:${c.kind}:${c.value.id}:${c.value.name}`;
          const now = Date.now();
          if (now - (announced.get(key) || 0) < 10000) continue;
          announced.set(key, now);
          if (announced.size > 500) announced.delete(announced.keys().next().value);
          const emote = fromV3(c.value);
          changeListeners.forEach((fn) => fn({ kind: c.kind, platform: channelOf[0], emote, oldName: c.oldName, actor }));
        }
      }
      break;
    }
    case "user.update": {
      // The channel may have switched its active emote set; reload it.
      for (const p of ["twitch", "kick"]) {
        if (channelUser[p] === body.id && channelPlatformId[p]) loadChannel(p, channelPlatformId[p]);
      }
      break;
    }
    case "cosmetic.create": {
      const o = body.object;
      if (!o?.data) return;
      if (o.kind === "PAINT") paints.set(o.data.id || o.id, { ...o.data, id: o.data.id || o.id });
      if (o.kind === "BADGE") badges.set(o.data.id || o.id, { ...o.data, id: o.data.id || o.id });
      break;
    }
    case "entitlement.create":
    case "entitlement.delete": {
      const o = body.object;
      if (!o) return;
      const create = type === "entitlement.create";
      for (const key of keyForConnections(o.user?.connections)) {
        let u = users.get(key);
        if (!u) {
          if (!create) continue;
          // retryAt 1: still looked up (personal emotes) when they first chat.
          u = { paintId: null, badgeId: null, personal: null, seen: Date.now(), retryAt: 1 };
          users.set(key, u);
        }
        if (o.kind === "PAINT") {
          if (create) { u.paintId = o.ref_id; needCosmetic(o.ref_id); }
          else if (u.paintId === o.ref_id) u.paintId = null;
        } else if (o.kind === "BADGE") {
          if (create) { u.badgeId = o.ref_id; needCosmetic(o.ref_id); }
          else if (u.badgeId === o.ref_id) u.badgeId = null;
        } else if (o.kind === "EMOTE_SET") {
          if (create) {
            // Fetch the set, then follow it.
            getJSON(`${V3}/emote-sets/${o.ref_id}`).then((set) => {
              u.personal = u.personal || new Map();
              for (const e of set.emotes || []) { const em = fromV3(e); u.personal.set(em.name, em); }
              setOwner.set(set.id, u.personal);
              followPersonal(key, u, set.id);
            }).catch(() => {});
          } else {
            const map = setOwner.get(o.ref_id);
            if (map && map === u.personal) u.personal = null;
          }
        }
        notify(key);
      }
      break;
    }
  }
}
