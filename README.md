# JexChat

A single chat overlay for **Twitch**, **Kick** and **YouTube**, built for OBS browser sources and hosted on Cloudflare Pages.

## Features

- **Twitch** chat through anonymous read-only IRC (no login, no keys)
- **Kick** chat through Kick's chat socket, via a small relay on the site (`functions/api/kick/`) because Kick only accepts connections from kick.com
- **YouTube** live chat through [Streamer.bot](https://streamer.bot) running on the streaming PC (see below): messages, channel emojis, Super Chats and Stickers, memberships, milestones and gifted memberships, deletions, timeouts and bans. 7TV doesn't know YouTube accounts, so YouTube chat uses the Twitch (else Kick) channel's 7TV, BTTV and FFZ emotes, and YouTube chatters get no 7TV paints or badges (`ytlegacy=` keeps the older relay Worker as a URL-only fallback that works on any PC, see below)
- **7TV**
  - global, channel and personal emotes
  - zero-width emotes stacked on the emote before them
  - name paints (gradients, radial gradients and image paints, with shadows)
  - 7TV badges
  - live updates: emotes added or removed on 7TV show up without a reload, and paint or badge changes apply to existing messages
- **BetterTTV and FrankerFaceZ**: global and channel emotes (BTTV live updates), BTTV and FFZ badges, and FFZ custom moderator/VIP badges
- **Emote modifiers**: BTTV `w! h! v! z! c! l! r! p! s!` and FFZ effect emotes (`ffzW`, `ffzX`, `ffzY`, `ffzSpin`, `ffzRainbow`, `ffzHyper`, `ffzSlide`, `ffzArrive`, `ffzLeave`, `ffzJam`, `ffzBounce`, `ffzCursed`)
- **Twitch badges** as images (global and the channel's own sub and bits badges)
- **Kick badges**, with the channel's custom subscriber badges as images
- **System messages**: subs, resubs, gifted subs, raids and hosts, watch streaks, announcements, bits, Kick gifts and redemptions
- **Moderation**: messages are removed when deleted, and all of a user's messages are removed on a timeout or ban, on both platforms (a sub or other event of theirs stays, without the text they typed with it)
- **Twitch chat GIFs** from Tier 2/3 subs (Twitch's built-in GIF picker)
- **Cheermotes**: Twitch's built-in cheermotes (Cheer100, Kappa500 …) show as animated images with the amount in the tier colour; a channel's own custom cheermotes stay as text
- **Emote combos**: when several people send the same emote-only message in a row, they collapse into one "KEKW ×5 combo" row (highlighted messages such as redeems keep their own row)
- Replies, first-time chatters, highlighted messages and Twitch shared chat

## Emote wall

`/emotewall` is a second overlay that uses the same Twitch, Kick and YouTube connections, but shows only emotes: every emote sent in chat (7TV, BTTV, FFZ, Twitch and Kick, with zero-width emotes and modifiers) floats across the screen. Emotes from deleted messages, timeouts and bans are removed. Build its URL on its own setup page, `/create/emotewall`, and add it to OBS as a full-screen Browser Source.

It reads `twitch`, `kick` (and the manual Kick ids), `youtube`, `ignore` and `demo` from the options below, and always uses 7TV (with personal emotes), BTTV, FFZ and emote modifiers. Its own options:

| Option | Default | Meaning |
| --- | --- | --- |
| `emotesize` | 72 | Emote height in px |
| `speed` | 8 | Seconds an emote takes to cross the screen |
| `direction` | up | `up`, `down`, `left` (right to left), `right` (left to right) or `random` |
| `permsg` | 5 | Most emotes taken from one message |
| `maxemotes` | 60 | Most emotes on screen at once; extra ones are skipped |
| `sway` | 1 | Gentle side-to-side drift |
| `system` | 1 | Emotes from sub and resub messages |

## Emote combos overlay

`/combos` is a separate overlay for emote combos. They look like the combos in chat, but the emote doesn't have to be sent back to back: a combo appears once enough different people have sent the same emote within a set time, whatever else is said in between. Emotes inside longer messages count. With `repeats=1` every message counts, so one person can count more than once. The count then goes up with each new person, and the combo hides when nobody new has joined for a while. Only one combo shows at a time, the one that grew last, at the bottom of the Browser Source; the others keep counting until they would have hidden, and come back if they grow again. Deleted messages, timeouts, bans and clears stop counting, and a combo left with too few goes away. Build its URL on `/create/combos`.

It reads `twitch`, `kick` (and the manual Kick ids), `youtube`, `size`, `emotescale`, `ignore` and `demo` from the options below. Its own options:

| Option | Default | Meaning |
| --- | --- | --- |
| `count` | 5 | How many different people must send the emote (at least 2) |
| `within` | 10 | Seconds they have to do it in |
| `stay` | 5 | Seconds a combo stays after its count last went up, then a 600ms fade |
| `repeats` | 0 | Count every message instead of every person. An emote repeated inside one message still counts once |

## Alerts

`/alerts` is a separate overlay for the bigger events: subs, resubs, gifts, raids, watch streaks, bits, announcements, follows, Kick gifts and YouTube Super Chats. First-time chatters, channel point redeems (Highlight My Message included), 7TV emote changes and plain chat are left out. Each type is off until the URL turns it on (a checkbox each in the generator). Each alert is a standalone box in chat's colours: a solid block with the event's icon at the left, then what happened in larger bold text with the message under it. It fills the full width of the Browser Source and stays on screen for a set time; alerts that arrive while one is showing wait in a queue and play in order. Deleted messages, timeouts, bans and clears take their alerts out of the queue (or off screen), as in chat. Build its URL on `/create/alerts`.

It reads `twitch`, `kick` (and the manual Kick ids), `youtube`, `streamerbot`, `size`, `emotescale`, `ignore` and `demo` from the options below. Its own options:

| Option | Default | Meaning |
| --- | --- | --- |
| `time` | 6 | Seconds each alert stays on screen (1 to 300), then a 600ms fade |
| `position` | top | `top`, `middle` (centered) or `bottom` of the Browser Source |
| `sub`, `gift`, `raid`, `bits`, `streak`, `announcement`, `charity`, `follow` | 0 | Set to 1 to show that type of alert. None show by default. `sub` covers resubs and YouTube memberships, `gift` gifted subs and memberships, `raid` Kick hosts, `bits` Kicks and Super Chats. `charity` is donations to a Twitch charity campaign, `follow` new Twitch and Kick followers (see below) |
| `minbits` | 0 | Cheers under this many bits get no alert (0 = all) |
| `minkicks` | 0 | Kick gifts under this many Kicks get no alert (0 = all) |
| `imgsub`, `imggift`, `imgraid`, `imgbits`, `imgstreak`, `imgannouncement`, `imgcharity`, `imgfollow` | none | Link to an image or GIF shown above that type of alert, 8 times the font size tall. `imgbits` also covers Kicks and Super Chats. A link that doesn't load leaves just the box. `/img/…` links to files in `public/img` work too |
| `sndsub`, `sndgift`, `sndraid`, `sndbits`, `sndstreak`, `sndannouncement`, `sndcharity`, `sndfollow` | none | Link to a sound (mp3, ogg, wav…) played when that type of alert appears. It can play on after its alert, but stops when the next one starts or its alert is deleted. Silent with `demo=1` |
| `volsub`, `volgift`, `volraid`, `volbits`, `volstreak`, `volannouncement`, `volcharity`, `volfollow` | 50 | Volume of that sound, 0 to 100 |

Follows aren't in chat, so `follow=1` gets them from [Streamer.bot](https://streamer.bot), and they only show on the PC running it. In Streamer.bot, connect the account of each channel in the URL (**Platforms → Twitch** or **Kick**) and start its WebSocket server (**Servers/Clients → WebSocket Server**) with authentication off. Add `streamerbot=host:port` by hand if it isn't on `127.0.0.1:8080`. Someone who follows again gets no second alert until the overlay reloads.

The code is `alerts.html`, `js/alerts.js` (queue and row building, through the `hooks` in render.js, so the chat overlay's code paths are untouched), `css/alerts.css`, `create/alerts.html` and `js/alertsetup.js`.

## Chat dock

`/dock` builds a chat for reading in a browser tab or an OBS custom dock. It has only the Channels and Look settings, always adds `dock=1`, and opens the chat in a new tab instead of offering a URL to copy. Its fade box starts at 0, so messages stay unless you set a time.

## Use it

1. Open the site's homepage and pick **Chat Overlay** (`/create/chat`). The homepage has a card for each generator; `/create` redirects to it.
2. Enter your Twitch and/or Kick channel and pick your options. The preview updates as you go.
3. Copy the URL, then in OBS add **Sources → + → Browser** and paste it. 450 × 800 is a good start.

All settings live in the overlay URL, so you can keep several overlays with different looks.

### URL options

| Option | Default | Meaning |
| --- | --- | --- |
| `twitch` | | Twitch channel name |
| `kick` | | Kick channel name |
| `kickchatroom`, `kickchannel`, `kickuser` | | Manual Kick ids, only if the channel lookup is blocked |
| `youtube` | 0 | YouTube chat from Streamer.bot (`youtube=1`, the "YouTube chat" box on the setup page; old `youtube=@handle` URLs still work, the value is ignored) |
| `streamerbot` | 127.0.0.1:8080 | Streamer.bot WebSocket server `host:port`, if not the default. On its own (`streamerbot=1` for the default address) it connects the chat overlay to Streamer.bot for [system messages](#system-messages-from-streamerbot) and Twitch reward names without YouTube chat. URL-only |
| `ytlegacy` | | Legacy YouTube source: our relay Worker reads the chat for this `@handle` (or channel ID, or a video ID for one stream), so it works on any PC. Waits for the channel to go live. Only channels in `YOUTUBE_CHANNELS` work. Used instead of `youtube` when both are set. URL-only |
| `size` | 20 | Font size in px. Emotes, badges and GIFs (up to 7× the font size tall) scale with it |
| `emotescale` | 1 | Emote size relative to the text (2 = twice as big). Lines with bigger emotes grow to fit them |
| `fade` | 30 | Seconds before a message fades out (0 = never) |
| `twitchicon`, `kickicon`, `youtubeicon` | 0 | Twitch / Kick / YouTube logo before names |
| `pronouns` | 0 | Show Twitch users' pronouns from [pronouns.alejo.io](https://pr.alejo.io/) |
| `hidelinks` | 0 | Replace links in messages with `[link]` |
| `censor` | 0 | Replace swear words and slurs with asterisks (endings like -ing or -ed stay visible; slurs are hidden whole) |
| `censorwords` | | Extra words to censor, comma separated (needs `censor=1`) |
| `ignore` | | Comma separated user names to hide |
| `demo` | 0 | Sample messages instead of live chat |
| `pin` | 0 | Seconds an event stays pinned above the chat when chat would push it off sooner, e.g. `pin=10` (`0` = never pin, events scroll away like normal chat). URL-only |
| `combos` | 1 | Emote combos. `combos=0` gives every emote-only message its own row. URL-only |
| `dock` | 0 | For reading chat in a browser or OBS dock: dark background, scrollable, keeps up to 500 messages, nothing pinned, no fade unless `fade` is set. Follows new messages unless you scroll up. Links in chat are clickable and open in a new tab (unless `hidelinks` is on). URL-only |

Everything else is fixed, and old URLs that still set removed options keep working (those options are ignored):

- Text has a black outline, 1px at the default size 20 (scales with size). Badges and emotes have none.
- Up to 40 messages are kept. New messages fade in over 250ms. Deleted, banned and cleared messages vanish at once; messages hidden by `fade` fade out over 600ms.
- Channel point redeems with text and Highlight My Message are always shown, highlighted, but never pinned. Twitch redeems also show the reward's name when the overlay is connected to Streamer.bot (`youtube=1` or `streamerbot=1`) and Streamer.bot is signed in to that Twitch channel.
- Subs, gifts, bits, raids, watch streaks and announcements are always shown, and scroll away like normal chat. To keep them on screen longer, add `pin=10` to the URL: if chat would push one off the top within 10 seconds, it's pinned above the chat until the time is up (at most 3 at once).
- Chat polls (always on): a mod or the broadcaster on any connected platform types `!poll [seconds] Question | Option 1 | Option 2 …` (`//` works in place of `|`; 2 to 9 options, 10 to 600 seconds, default 60). Viewers vote by sending just the option's number; each person gets one vote and a new number changes it, and votes from Twitch, Kick and YouTube count together. The results card sits at the top, above pinned events, while the poll runs and for 15 seconds after it ends, with the winner outlined. `!endpoll` ends it early, and a new `!poll` replaces the running one. The `!poll`/`!endpoll` messages are hidden; votes still show in chat. A `!poll` with fewer than two options is left as a normal message.
- Always on: reply context, Twemoji, 7TV (emotes, zero-width, personal emotes, paints, badges), BTTV and FFZ (emotes, modifiers, badges), Twitch shared chat (chat only), and Twitch chat GIFs. Emote combos with the counter pop are on unless the URL has `combos=0`.

## Deploy on Cloudflare Pages

1. In Cloudflare: **Workers & Pages → Create → Pages → Connect to Git**, pick this repo.
2. Build settings: framework preset **None**, build command empty, build output directory **`public`**.
3. Deploy. The `functions/` folder is picked up automatically.


## How it's put together

```
public/
  index.html        homepage: a card linking to each generator
  create/chat.html  chat overlay setup page (URL builder + live preview, js/setup.js)
  overlay.html      the overlay OBS loads
  alerts.html       the alerts overlay (js/alerts.js, css/alerts.css; setup page create/alerts.html)
  combos.html       the emote combos overlay (js/combos.js, css/combos.css; setup page create/combos.html)
  js/config.js      reads URL options
  js/render.js      builds rows, paints, zero-width stacking, removals
  js/seventv.js     7TV emotes, cosmetics, EventAPI live updates
  js/thirdparty.js  BTTV and FFZ emotes, modifiers, badges
  js/tokenize.js    turns text into emotes and applies modifiers
  js/twitch.js      Twitch IRC
  js/twitch-badges.js
  js/kick.js        Kick chat (Centrifugo, via the relay)
  js/youtube.js     YouTube chat (from Streamer.bot's WebSocket server)
  js/youtube-legacy.js  legacy YouTube chat (`ytlegacy`, from the YouTube relay)
  js/net.js         fetch helpers: timeouts, retrying failed loads
  js/demo.js        sample messages for the preview
functions/api/
  kick/[slug].js    Kick channel lookup fallback
  kick/token.js     Kick chat guest token (relay; only for pages from this site)
  kick/ws.js        Kick chat socket pass-through (relay; only for pages from this site)
  youtube/ws.js     hands the overlay's socket to the legacy YouTube relay (only for pages from this site)
workers/youtube/    the legacy YouTube relay Worker (its own deploy, see below)
```

Data sources: Twitch IRC, Kick's chat and channel API, YouTube chat via Streamer.bot (or YouTube's web live chat for `ytlegacy`), 7TV REST/GraphQL/EventAPI, BetterTTV, FrankerFaceZ, and api.ivr.fi for Twitch badges.

## YouTube chat (Streamer.bot)

The overlay reads YouTube chat from [Streamer.bot](https://streamer.bot), which connects to
YouTube itself. Set it up once on the streaming PC:

1. In Streamer.bot, connect your YouTube account (**Platforms → YouTube**).
2. Turn on the WebSocket server (**Servers/Clients → WebSocket Server**): auto start on, address
   `127.0.0.1`, port `8080`, **authentication off**.
3. Tick **YouTube chat** on the setup page (it adds `youtube=1`; add `streamerbot=host:port` by hand if you changed the address).

Because it talks to Streamer.bot on `127.0.0.1`, YouTube chat only shows in overlays and docks
open on the PC running Streamer.bot. If Streamer.bot isn't running, the overlay retries every
30 seconds; Twitch and Kick are unaffected.

## System messages from Streamer.bot

Any Streamer.bot action can put a system message in the chat overlay: a plain line in yellow
text, the same height as chat, with no box. The overlay listens whenever it is connected to
Streamer.bot: with `youtube=1`, or with `streamerbot=1` (or `streamerbot=host:port`) if you don't
use YouTube chat. The WebSocket server must be set up as in step 2 above.

Set up once:

1. Copy the whole of [`streamerbot/system-message.sb`](streamerbot/system-message.sb).
2. In Streamer.bot, click **Import**, paste it into **Import String**, and click **Import**. This adds
   the action **jexchat - System Message** (group `jexchat`). It has no trigger of its own.

Then, in any action that should post a message:

1. Add **Core → Arguments → Set Argument**: variable `text`, value for example `%user% just followed!`.
2. Add **Core → Actions → Run Action**: **jexchat - System Message**.

The text is shown as plain text (no HTML or emotes). Like YouTube chat, this only works in
overlays and docks open on the PC running Streamer.bot. The alerts overlay and emote wall don't
show these messages.

The action's C# is in `streamerbot/system-message.cs`. It broadcasts
`{"jexchat": "system", "text": "..."}` with `CPH.WebsocketBroadcastJson`; the overlay ignores
broadcasts without `"jexchat": "system"`. After changing the C#, run
`node streamerbot/build-import.mjs` to rebuild the import string.

## Legacy YouTube relay (`ytlegacy`)

The older YouTube source, kept as a URL-only option for overlays that aren't on the PC running Streamer.bot.

YouTube's chat can't be read from the overlay directly (no cross-origin access), and polling
it through Pages Functions cost ~1,800 requests an hour. Instead a separate Worker,
`jexchat-youtube` in `workers/youtube/`, holds one Durable Object per YouTube channel. It
finds the live stream, polls the chat every 2 seconds in alarm batches (about 60 billed
requests an hour, all on the free plan), and pushes new chat to every overlay connected for
that channel. When no overlay is connected it stops. It stores nothing.

The Pages site binds to it in `wrangler.toml` (`YOUTUBE_CHAT`, `script_name = "jexchat-youtube"`).
A Pages deploy fails while that binding names a Worker that doesn't exist, so **the Worker
must be deployed before the binding is added** (on a fresh setup):

- Dashboard: **Workers & Pages → Create → Import a repository**, pick this repo, set the root
  directory to `workers/youtube` (Settings → Build), deploy command `npx wrangler deploy`. It redeploys on each push to `main`.
- Or from a terminal: `cd workers/youtube && npx wrangler deploy`.

To keep the free allowance for your own stream, `YOUTUBE_CHANNELS` in `wrangler.toml` lists
the allowed `@handles` (or channel IDs), comma-separated. Other
channels then get a one-time "only works for its owner's channels" notice and the overlay stops
trying. Empty, any channel can use it.

Without the Worker, `/api/youtube/ws` answers 503 and the overlay keeps retrying; Twitch and
Kick are unaffected. `node tests/youtube-relay.mjs` tests the relay with a fake YouTube.

## Tests

`tests/scenarios.cjs` runs ~200 chat scenarios (deletions, timeouts, bans, clears, system messages, combos, options, animations, overflow, the generators, the emote wall, emote combos, dock and alerts) against the overlay in a headless browser, by feeding fake Twitch and Kick events through the real handlers. Serve `public/` locally, then run `node tests/scenarios.cjs` with Playwright installed.

`tests/stress.cjs` tries to break it: message floods, delete and ban storms, malformed Twitch and Kick data, HTML in names, layout-wrecking messages, gift bombs, out-of-range URL values, dropped, flapping and silently dead sockets (Twitch, Kick, 7TV), and a 40,000-message run that checks memory stays flat, and loads that fail at startup recovering later. Run it the same way.

Both run automatically on every pull request (GitHub Actions, `.github/workflows/tests.yml`).
