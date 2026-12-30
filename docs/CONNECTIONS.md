# Connecting an overlay to Streamer.bot, Twitch and Kick

How to get chat and events into a new overlay, with code to copy. The code here stands alone: plain browser JavaScript, no libraries, nothing imported from this repo. Written December 30, 2026.

What "checked" means here:
- **Live**: seen working against the real service.
- **Docs**: taken from Streamer.bot's published schemas, not seen live. Field names there have been wrong or different before, so log a real event first (see [Checking an event](#checking-an-event)).

## Which connection to use

| | Streamer.bot | Twitch chat directly | Kick chat directly |
|---|---|---|---|
| Works on | Only the PC running Streamer.bot (or your network, with setup) | Any PC | Any PC |
| Needs | Streamer.bot open and signed in to the channel | Nothing, only a channel name | A small relay on your site (two files) |
| Channels | Only your own | Any | Any |
| Chat messages | Yes | Yes | Yes |
| Subs, gifts, raids, bits / Kicks | Yes, but no Kick host event | Yes | Yes |
| Follows | Yes | No | No |
| Channel point redeems | All of them | Only ones with typed text, without the reward's name | All of them |
| Hype trains, polls, predictions, goals, ads | Yes (Twitch) | No | No |
| Deleted messages, bans, timeouts | Twitch: all. Kick: bans and timeouts only | All | All |
| Your own custom events | Yes | No | No |
| Run a Streamer.bot action from the overlay | Yes | No | No |

- **An overlay for your own stream, on the streaming PC:** use Streamer.bot alone. One connection covers Twitch, Kick and YouTube.
- **An overlay others will use, or for any channel:** connect to Twitch and Kick directly.
- **Both:** chat directly, and Streamer.bot only for what chat lacks (follows, all redeems). This is what jexchat does. Take each kind of event from one source only, or it shows twice.
- **An overlay that lives in this repo:** don't copy anything, use [the existing modules](#inside-this-repo).

## Shared helper: a socket that stays connected

All three connections use this. It reconnects after 1, 2, 4… up to 30 seconds, and replaces a socket that has gone silent (after a network drop, a dead socket can look open for a long time).

```js
// on.open(c) and on.message(text, c), where c has:
//   send(text or object), ok() = connected properly, restart() = drop it and connect again
// quiet: replace the socket after this many ms without a message (0 = never)
// ping: text to send every 30 seconds
function keepOpen(url, on, { quiet = 0, ping = "" } = {}) {
  let tries = 0;
  const open = () => {
    const ws = new WebSocket(url);
    let last = Date.now();
    let done = false;
    const c = {
      send: (m) => ws.readyState === 1 && ws.send(typeof m === "string" ? m : JSON.stringify(m)),
      ok: () => { tries = 0; },
      restart: () => {
        if (done) return;
        done = true;
        clearInterval(timer);
        ws.close();
        setTimeout(open, Math.min(30000, 1000 * 2 ** tries++));
      },
    };
    const timer = setInterval(() => {
      if (quiet && Date.now() - last > quiet) c.restart();
      else if (ping) c.send(ping);
    }, 30000);
    ws.onopen = () => on.open?.(c);
    ws.onmessage = (e) => { last = Date.now(); if (!done) on.message(String(e.data), c); };
    ws.onclose = ws.onerror = c.restart;
  };
  open();
}
```

## Streamer.bot

### Set up
1. Connect the accounts under **Platforms → Twitch** and **Kick**.
2. **Servers/Clients → WebSocket Server**: start it and turn on **Auto Start**. The default address is `127.0.0.1`, port `8080`, endpoint `/`.
3. Leave **Authentication** off unless you need it. When it's on, only `SendMessage` needs the password, unless **Enforce** is on too (then everything does).

### How it talks
Everything is JSON text over one WebSocket (`ws://127.0.0.1:8080/`).

1. On connect, Streamer.bot sends `{"request": "Hello", "info": {…}}`. With a password set it also holds `authentication: {salt, challenge}`.
2. If there is a password, answer with `Authenticate`: `base64(sha256(base64(sha256(password + salt)) + challenge))`.
3. Send `Subscribe` with the events you want. **Nothing arrives until you do.** The reply has your `id` and `status: "ok"`.
4. Events arrive as `{"timeStamp", "event": {"source": "Twitch", "type": "Follow"}, "data": {…}}`.

`Hello`, `Subscribe` and the event envelope are checked live (Streamer.bot 1.0.7, December 17). Authentication is from the docs.

```js
// streamerbot({ Twitch: ["Follow"], Kick: ["Follow"] }, (source, type, data) => { … })
// Returns request(name, fields), for example request("DoAction", { action: { name: "My action" } }).
function streamerbot(events, onEvent, { address = "127.0.0.1:8080", password = "" } = {}) {
  const waiting = new Map(); // request id -> resolve
  let conn = null;
  let nextId = 1;
  const request = (name, fields = {}) => new Promise((resolve) => {
    if (!conn) return resolve({ status: "error", error: "not connected" });
    const id = "req" + nextId++;
    waiting.set(id, resolve);
    conn.send({ request: name, id, ...fields });
  });
  const sha = async (s) => {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
    return btoa(String.fromCharCode(...new Uint8Array(hash)));
  };
  const hello = async (auth, c) => {
    conn = c;
    if (auth && password) {
      const r = await request("Authenticate", { authentication: await sha(await sha(password + auth.salt) + auth.challenge) });
      if (r.status !== "ok") return console.error("Streamer.bot: wrong password", r);
    }
    const r = await request("Subscribe", { events });
    if (r.status === "ok") c.ok();
    else console.error("Streamer.bot refused the subscription", r);
  };
  keepOpen(`ws://${address}/`, {
    message(text, c) {
      const m = JSON.parse(text);
      if (m.request === "Hello") hello(m.authentication, c);
      else if (m.event) onEvent(m.event.source, m.event.type, m.data);
      else if (waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
    },
  });
  return request;
}
```

There is also an official library, [`@streamerbot/client`](https://streamerbot.github.io/client/) (one script tag, global `Streamerbot`), which does all of this and has typed helpers. The code above is about 40 lines, so overlays here don't need it. Its types for `data` (version 2.0.2) are out of date: see below.

### Starter overlay
Save as an `.html` file with the two functions above pasted in, and add it to OBS as a browser source (**Local file** works).

```html
<!DOCTYPE html>
<meta charset="utf-8">
<body style="font: 700 40px sans-serif; color: #fff">
<div id="box"></div>
<script>
/* paste keepOpen and streamerbot here */
streamerbot({ Twitch: ["Follow"], Kick: ["Follow"] }, (source, type, data) => {
  const who = data.targetUser || data.user; // Twitch, Kick
  if (!who?.name) return console.warn("no name in this event", type, data);
  document.getElementById("box").textContent = `${who.name} followed on ${source}!`;
});
</script>
```

Set names and messages with `textContent`, never `innerHTML`: viewers choose that text.

### Events worth having
All from the docs' schemas (read December 30). `user`, `targetUser`, `recipient` and `raider` are objects with `id`, `login` and `name`.

| Subscribe to | Fields in `data` |
|---|---|
| **Twitch** `ChatMessage` | `user` (+ `role`, `color`, `subscribed`, `badges[] {name, version, imageUrl}`), `messageId`, `text`, `parts[]`, `isReply`, `reply {userName, msgBody}`, `meta {firstMessage, isHighlighted, isMe}`, `isFromSharedChatGuest` |
| `ChatMessageDeleted` | `messageId`, `targetUser` |
| `ChatCleared` | nothing needed |
| `UserBanned`, `UserTimedOut` | `targetUser`, `reason`, `duration` (timeouts) |
| `Follow` | **`targetUser`**, `followedAt` |
| `Cheer` | like `ChatMessage`, + `bits` |
| `Sub` | `user`, `subTier`, `isPrime`, `systemMessage` |
| `ReSub` | `user`, `cumulativeMonths`, `streakMonths`, `subTier`, `text`, `systemMessage` |
| `GiftSub` | `user`, `recipient`, `subTier`, `fromCommunitySubGift` (true = part of a `GiftBomb`, so skip it if you show those) |
| `GiftBomb` | `user`, `total`, `subTier`, `recipients[]` |
| `Raid` | `raider`, `viewers` |
| `RewardRedemption` | `user`, `userInput`, `reward {id, title, cost}`, `redemptionId` |
| `WatchStreak` | `user`, `streakCount`, `text` |
| `Announcement` | `user`, `text`, `announcementColor` |
| **Kick** `ChatMessage` | `user` (+ `role`, `color`, `isSubscribed`, `badges[]`, `profilePicture`), `messageId`, `text`, `parts[]`, `isReply`, `reply {content, sender}`, **`FirstMessage`** (capital F) |
| `Follow` | **`user`** |
| `Subscription`, `Resubscription` | `user`, `duration` |
| `GiftSubscription` | `user`, `recipient`, `isAnonymous` |
| `MassGiftSubscription` | `user`, `recipients[]`, `isAnonymous` |
| `KicksGifted`, `RewardRedemption`, `UserBanned`, `UserTimedOut` | They exist, but no schema is published: log one |
| **General** `Custom` | whatever your action sent (next section) |

- `parts[]` is the message cut into text and emotes. The schema doesn't describe Twitch's entries. Kick's are `{type, text}` or `{type, text, source, imageUrl, zeroWidth}`. On YouTube, live text parts came with no `type`, so treat "has an `imageUrl`" as the emote test.
- `role` is a number. In Streamer.bot 1 is viewer, 2 VIP, 3 moderator, 4 broadcaster (from memory, check against your own messages).
- Many more events exist: hype trains, polls, predictions, goals, ads, shoutouts, donations (Streamlabs, StreamElements, Ko-fi). `await request("GetEvents")` lists what your version has, and the [events reference](https://docs.streamer.bot/api/websocket/events) has a page for each.

**The docs and the npm library disagree on names.** The docs say `data.user.name`, the library's types say flat `data.user_name` (follows, redeems). An earlier jexchat version read the viewer of a redeem and showed "Someone redeemed" on a live stream (December 22), and the real payload has never been captured. So for `Follow` and `RewardRedemption`, log a real one before you build on it, and show nothing rather than "Someone" when the name is missing.

### Checking an event
Paste the two functions into the browser console on the streaming PC, on any page Chrome lets reach `ws://127.0.0.1` (a local `.html` file is simplest), then:

```js
streamerbot({ Twitch: ["Follow", "RewardRedemption"], Kick: ["Follow", "KicksGifted", "RewardRedemption"] },
  (source, type, data) => console.log(source, type, JSON.stringify(data, null, 2)));
```

Right-click a trigger in Streamer.bot to send a test event. Test events may not match real ones exactly, so check a real one too. Add what you learn to the table above.

### Sending your own events to an overlay
Any action can push data to every overlay subscribed to `General: ["Custom"]`. Add **Core → C# → Execute C# Code**:

```csharp
using System;
using Newtonsoft.Json;

public class CPHInline
{
    public bool Execute()
    {
        CPH.TryGetArg("user", out string user);
        CPH.WebsocketBroadcastJson(JsonConvert.SerializeObject(new { overlay = "my-overlay", kind = "spin", user }));
        return true;
    }
}
```

The overlay gets that object as `data`:

```js
streamerbot({ General: ["Custom"] }, (source, type, data) => {
  if (data?.overlay !== "my-overlay") return; // every overlay gets every broadcast
  console.log(data.kind, data.user);
});
```

This is the best route for anything complicated: Streamer.bot does the logic (commands, cooldowns, points, any platform) and the overlay only draws the result. It also avoids the field name problem, because you choose the fields. jexchat's version is `streamerbot/system-message.cs`.

### Running an action from an overlay

```js
const request = streamerbot({ General: ["Custom"] }, () => {});
const runAction = () => request("DoAction", { action: { name: "My action" }, args: { winner: "Tyler" } });
```

The action reads `winner` as `%winner%`. Call it after the connection is up: before that, `request` answers `{status: "error"}`. Other requests: `GetActions`, `GetBroadcaster` (your channel names and ids on each platform), `GetActiveViewers`, `GetGlobal`, and `SendMessage` (chat as you or the bot, password needed). See the [requests reference](https://docs.streamer.bot/api/websocket/requests).

### Gotchas
- **Only the streaming PC.** `ws://127.0.0.1` works from an `https://` page, because browsers trust the PC itself. Any other address, such as `ws://192.168.1.10:8080`, is blocked from an `https://` page. From another PC, open the overlay over `http://` or as a local file and set the server's Address to `0.0.0.0`, or use a tunnel with `wss://` ([remote access](https://docs.streamer.bot/api/websocket/recipes/remote-access)). Set a password and Enforce first.
- **Normal Chrome may ask permission** to reach local devices (147 and later). OBS doesn't ask today, but its developers call that temporary.
- **A good subscription doesn't prove the platform is connected.** Streamer.bot says `ok` even when it isn't signed in to Twitch or Kick.
- **`crypto.subtle` (the password step) needs `https://`, `localhost` or a local file.**
- **Don't put the password in a URL or a public repo.**

## Twitch chat directly

Twitch lets anyone read any channel's chat without signing in: connect to its IRC server over a WebSocket with the name `justinfan` and some digits. Read-only. jexchat has used this live since December.

```js
// twitchChat("jexetic", (command, tags, text, login) => { … })
function twitchChat(channel, onLine) {
  const unescape = (v) => v.replace(/\\(.)/g, (_, c) => ({ s: " ", ":": ";", r: "\r", n: "\n" })[c] ?? c);
  keepOpen("wss://irc-ws.chat.twitch.tv:443", {
    open(c) {
      c.send("CAP REQ :twitch.tv/tags twitch.tv/commands");
      c.send("PASS SCHMOOPIIE");
      c.send("NICK justinfan" + Math.floor(10000 + Math.random() * 80000));
      c.send("JOIN #" + channel.toLowerCase());
    },
    message(data, c) {
      for (const line of data.split("\r\n")) {
        // @tags :login!user@host COMMAND #channel :text
        const m = /^(?:@(\S+) )?(?::(\S+) )?(\S+)(?: (?!:)[^:]*?)?(?: :(.*))?$/s.exec(line);
        if (!m) continue;
        const [, rawTags = "", prefix = "", command, text = ""] = m;
        if (command === "PING") { c.send("PONG :" + text); continue; }
        if (command === "RECONNECT") { c.restart(); return; }
        if (command === "ROOMSTATE") c.ok(); // the channel exists and we're in it
        const tags = {};
        for (const kv of rawTags.split(";")) {
          const eq = kv.indexOf("=");
          if (eq > 0) tags[kv.slice(0, eq)] = unescape(kv.slice(eq + 1));
        }
        onLine(command, tags, text, prefix.split("!")[0]);
      }
    },
  }, { quiet: 150000, ping: "PING :keepalive" });
}
```

| Command | Means | Useful tags |
|---|---|---|
| `PRIVMSG` | A chat message | `id`, `user-id`, `display-name`, `color`, `badges` (`moderator/1,subscriber/12`), `emotes`, `bits`, `first-msg=1`, `custom-reward-id` (a redeem with text), `msg-id=highlighted-message`, `reply-parent-display-name`, `reply-parent-msg-body` |
| `USERNOTICE` | Sub, gift, raid, announcement, watch streak | `msg-id` says which: `sub`, `resub`, `subgift`, `submysterygift`, `raid`, `announcement`, `viewermilestone`. `system-msg` is a ready-made sentence, `login` and `display-name` who did it |
| `CLEARMSG` | One message deleted | `target-msg-id` |
| `CLEARCHAT` | Timeout or ban, or with no `target-user-id` the whole chat cleared | `target-user-id`, `ban-duration` |
| `ROOMSTATE` | You joined | `room-id` (the channel's user id, which 7TV needs) |

- **A wrong channel name gives no error**, only silence. If no `ROOMSTATE` comes within about 15 seconds, say so.
- **`emotes` positions count code points**, not JavaScript string units: use `Array.from(text)` before slicing. Format `25:0-4,12-16/1902:6-10`. Image: `https://static-cdn.jtvnw.net/emoticons/v2/{id}/default/dark/2.0`.
- **`/me` messages** arrive as `\u0001ACTION text\u0001`.
- **Gift bombs** send one `submysterygift`, then a `subgift` per person with the same `msg-param-community-gift-id`. Show one or the other.
- **Shared chat**: partner channels' messages arrive too, with a `source-room-id` that differs from `room-id`.
- **Badge images** aren't in chat: `https://api.ivr.fi/v2/twitch/badges/global` and `/channel?login=NAME` (no key).

Full version: `public/js/twitch.js`.

## Kick chat directly

Kick's chat socket only accepts connections from kick.com itself, so a page can't reach it alone. Your site needs a relay. This isn't an official API (Kick changed it in October 2026 and may again), so if Streamer.bot fits, prefer it.

**The relay is two Cloudflare Pages Functions**: copy `functions/api/kick/token.js` and `ws.js` into the new site's `functions/api/kick/`, and `[slug].js` too as a backup for the channel lookup. They need no settings or keys. They only answer pages on their own site, so a new overlay can't use chat.jexetic.com's relay from another address: put the overlay in this repo, or copy the files. Kick chat therefore never works from a local file.

1. Look up the channel: `https://kick.com/api/v2/channels/{name}` gives `id`, `user_id` (for 7TV) and `chatroom.id`. Browsers may call this one directly.
2. `POST /api/kick/token` gives a guest `token`, good for 45 minutes.
3. Open `/api/kick/ws`, send `connect` with the token, then `subscribe` to the chat channel. This is the Centrifugo protocol: one JSON object per line, and `{}` is a ping that must be answered with `{}`.

```js
// kickChat("jexetic", (event, data) => { … })
async function kickChat(name, onEvent) {
  const get = (url) => fetch(url).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status + " " + url))));
  const slug = encodeURIComponent(name.toLowerCase());
  const info = await get("https://kick.com/api/v2/channels/" + slug).catch(() => get("/api/kick/" + slug));
  const channels = [`chatrooms.${info.chatroom.id}.v2`, `chatroom_${info.chatroom.id}`, `channel.${info.id}`, `channel_${info.id}`];
  keepOpen(location.origin.replace(/^http/, "ws") + "/api/kick/ws", {
    async open(c) {
      try {
        const { token } = await fetch("/api/kick/token", { method: "POST" }).then((r) => r.json());
        if (!token) throw new Error("no token");
        c.send({ id: 1, connect: { token, name: "js" } });
        channels.forEach((channel, i) => c.send({ id: i + 2, subscribe: { channel } }));
      } catch (e) { console.warn("Kick token failed", e); c.restart(); }
    },
    message(data, c) {
      for (const line of data.split("\n")) {
        if (!line.trim()) continue;
        const m = JSON.parse(line);
        if (line.trim() === "{}") c.send({});
        else if (m.id === 2 && m.error) return c.restart(); // no chat would ever come
        else if (m.id === 2) c.ok();
        else if (m.connect?.ttl) setTimeout(c.restart, (m.connect.ttl - 60) * 1000); // a new token before this one ends
        const pub = m.push?.pub?.data;
        if (pub?.event) onEvent(pub.event.replace(/^App\\Events\\/, ""), typeof pub.data === "string" ? JSON.parse(pub.data) : pub.data);
      }
    },
  }, { quiet: 75000 });
}
```

It can miss a second or so of chat every 45 minutes, when it reconnects. `public/js/kick.js` avoids that by opening the new socket before closing the old one.

| Event | Fields |
|---|---|
| `ChatMessageEvent` | `id`, `content`, `sender {id, username, slug, identity {color, badges, badges_v2}}`. `type: "reply"` has `metadata.original_sender.username` and `original_message.content`. `type: "celebration"` is a shared resub (`metadata.celebration.total_months`) |
| `MessageDeletedEvent` | `message.id` |
| `UserBannedEvent` | `user.id` (bans and timeouts) |
| `ChatroomClearEvent` | none |
| `SubscriptionEvent` | `username`, `months` |
| `GiftedSubscriptionsEvent` | `gifter_username`, `gifted_usernames[]`, `gifter_total` |
| `StreamHostEvent` | `host_username`, `number_viewers` |
| `RewardRedeemedEvent` | `username`, `reward_title`, `user_input` |
| `KicksGifted` | `sender.username`, `gift {name, amount}`, `message` |

- **Emotes** are inside the text as `[emote:12345:NAME]`, sometimes stuck to the word before. Image: `https://files.kick.com/emotes/{id}/fullsize`.
- **The same event can arrive twice** around a reconnect: remember the last few hundred message `id`s.

Full version: `public/js/kick.js`.

## Inside this repo

A new page here can reuse everything (chat, 7TV, badges, the Kick relay, reconnecting) in a few lines. Setting a hook sends the messages to your code instead of the chat overlay:

```html
<script type="module">
import { config } from "/js/config.js"; // reads twitch= and kick= from the URL
import { hooks } from "/js/render.js";
import { connectTwitch } from "/js/twitch.js";
import { connectKick } from "/js/kick.js";

hooks.message = (m) => console.log(m.platform, m.user, m.fragments); // also: id, userKey, color, badges, roles, highlight, bits
hooks.system = (n) => console.log(n.platform, n.kind, n.text);       // subs, gifts, raids…
hooks.status = (platform, text) => console.log(platform, text);
hooks.removeById = (id) => {};       // a deleted message
hooks.removeByUser = (userKey) => {}; // a ban or timeout
hooks.clearPlatform = (platform) => {};

if (config.twitch) connectTwitch(config.twitch);
if (config.kick) connectKick();
</script>
```

Set every hook: one left out runs the chat overlay's own code. `public/js/emotewall.js` is the smallest full example, and `connectYouTube` in `public/js/youtube.js` is the Streamer.bot connection (it handles only the events jexchat uses, so for others copy `streamerbot` from above). More in the "Other overlays" section of `docs/NOTES.md`.
