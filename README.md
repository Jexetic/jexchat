# JexChat

A single chat overlay for **Twitch** and **Kick**, built for OBS browser sources and hosted on Cloudflare Pages.

## Features

- **Twitch** chat through anonymous read-only IRC (no login, no keys)
- **Kick** chat through Kick's chat socket, via a small relay on the site (`functions/api/kick/`) because Kick only accepts connections from kick.com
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
- **Moderation**: messages are removed when deleted, and all of a user's messages are removed on a timeout or ban, on both platforms
- **Twitch chat GIFs** from Tier 2/3 subs (Twitch's built-in GIF picker)
- **Cheermotes**: Twitch's built-in cheermotes (Cheer100, Kappa500 …) show as animated images with the amount in the tier colour; a channel's own custom cheermotes stay as text
- **Emote combos**: when several people send the same emote-only message in a row, they collapse into one "KEKW ×5 combo" row
- Replies, first-time chatters, highlighted messages and Twitch shared chat

## Emote wall

`/emotewall` is a second overlay that uses the same Twitch and Kick connections, but shows only emotes: every emote sent in chat (7TV, BTTV, FFZ, Twitch and Kick, with zero-width emotes and modifiers) floats across the screen. Emotes from deleted messages, timeouts and bans are removed. Build its URL on its own setup page, `/create/emotewall`, and add it to OBS as a full-screen Browser Source.

It reads `twitch`, `kick` (and the manual Kick ids), `ignore`, `system`, `7tv`, `personal`, `bttv`, `ffz`, `modifiers` and `demo` from the options below, plus its own:

| Option | Default | Meaning |
| --- | --- | --- |
| `emotesize` | 72 | Emote height in px |
| `speed` | 8 | Seconds an emote takes to cross the screen |
| `direction` | up | `up`, `down`, `left` (right to left), `right` (left to right) or `random` |
| `permsg` | 5 | Most emotes taken from one message |
| `maxemotes` | 60 | Most emotes on screen at once; extra ones are skipped |
| `sway` | 1 | Gentle side-to-side drift |

## Use it

1. Open `/create` on the site (linked from the homepage).
2. Enter your Twitch and/or Kick channel and pick your options. The preview updates as you go.
3. Copy the URL, then in OBS add **Sources → + → Browser** and paste it. 450 × 800 is a good start.

All settings live in the overlay URL, so you can keep several overlays with different looks.

### URL options

| Option | Default | Meaning |
| --- | --- | --- |
| `twitch` | | Twitch channel name |
| `kick` | | Kick channel name |
| `kickchatroom`, `kickchannel`, `kickuser` | | Manual Kick ids, only if the channel lookup is blocked |
| `size` | 20 | Font size in px |
| `max` | 40 | Messages kept on screen |
| `pintime` | 10 | Seconds that subs, gifts, bits, raids, watch streaks and other highlighted messages are kept on screen. If chat would push one off the top sooner, it's pinned above the chat until the time is up (at most 3 at once). 0 = off |
| `fade` | 30 | Seconds before a message fades out (0 = never). Always fades, even with animations off |
| `emotescale` | 1 | Emote size relative to the text (2 = twice as big) |
| `outline` | 1 | Text outline thickness in px (0 = none) |
| `twitchicon`, `kickicon` | 0 | Twitch / Kick logo before names |
| `replies` | 1 | Reply line |
| `7tv`, `personal`, `paints`, `7tvbadges` | 1 | 7TV features |
| `bttv`, `ffz` | 1 | BTTV / FFZ emotes |
| `modifiers` | 1 | BTTV and FFZ emote modifiers |
| `extbadges` | 1 | BTTV and FFZ badges |
| `system` | 1 | Subs, gifts, raids, watch streaks… |
| `shared` | 1 | Show Twitch shared chat messages (chat only; partner channels' subs, raids and other events are never shown) |
| `combo` | 1 | Collapse back-to-back emote-only messages from different people into a combo counter |
| `dedupe` | 1 | When someone sends the same message twice in a row with nothing in between, the existing line takes a quick "hit" (one per repeat) instead of adding another |
| `gifs` | 1 | Show Twitch chat GIFs |
| `redeems` | 1 | Highlight channel point redemptions that come with text |
| `hidelinks` | 0 | Replace links in messages with `[link]` |
| `censor` | 0 | Replace swear words and slurs with asterisks (endings like -ing or -ed stay visible; slurs are hidden whole) |
| `censorwords` | | Extra words to censor, comma separated (needs `censor=1`) |
| `gifheight` | 140 | Max GIF height in px |
| `animin` | none | New message animation: `none`, `fade`, `slideup`, `slideleft`, `slideright`, `pop` |
| `animspeed` | 600 | New message animation length in ms. Messages hidden by `fade` always fade out over 600ms. Deleted, banned and cleared messages always vanish at once |
| `combobump` | 1 | Combo counter pops when it goes up |
| `subgradient` | 0 | Subscribers' names shimmer in a slow gradient of their own colour (7TV paints take priority) |
| `vipgradient`, `modgradient` | 0 | The same shimmer for VIPs and mods |
| `twemoji` | 1 | Draw emoji as [Twemoji](https://github.com/jdecked/twemoji) images instead of the system emoji font |
| `pronouns` | 0 | Show Twitch users' pronouns from [pronouns.alejo.io](https://pr.alejo.io/) |
| `hidecmds` | 0 | Hide messages starting with `!` |
| `ignore` | | Comma separated user names to hide |
| `demo` | 0 | Sample messages instead of live chat |

## Deploy on Cloudflare Pages

1. In Cloudflare: **Workers & Pages → Create → Pages → Connect to Git**, pick this repo.
2. Build settings: framework preset **None**, build command empty, build output directory **`public`**.
3. Deploy. The `functions/` folder is picked up automatically.

Optional: set `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET` (from [dev.twitch.tv/console](https://dev.twitch.tv/console)) under **Settings → Variables and Secrets** to enable a backup source for Twitch badges. The overlay works without them.

## How it's put together

```
public/
  index.html        homepage (short blurb, link to /create, copy button for Jexetic's overlay URL)
  create.html       setup page at /create (URL builder + live preview)
  overlay.html      the overlay OBS loads
  js/config.js      reads URL options
  js/render.js      builds rows, paints, zero-width stacking, removals
  js/seventv.js     7TV emotes, cosmetics, EventAPI live updates
  js/thirdparty.js  BTTV and FFZ emotes, modifiers, badges
  js/tokenize.js    turns text into emotes and applies modifiers
  js/twitch.js      Twitch IRC
  js/twitch-badges.js
  js/kick.js        Kick Pusher chat
  js/pipeline.js    keeps order while 7TV user data loads
  js/demo.js        sample messages for the preview
functions/api/
  kick/[slug].js    Kick channel lookup fallback
  twitch/badges.js  Twitch badge fallback (optional keys)
```

Data sources: Twitch IRC, Kick's chat and channel API, 7TV REST/GraphQL/EventAPI, BetterTTV, FrankerFaceZ, and api.ivr.fi for Twitch badges.

## Tests

`tests/scenarios.cjs` runs ~100 chat scenarios (deletions, timeouts, bans, clears, system messages, combos, options, animations, overflow, the generator) against the overlay in a headless browser, by feeding fake Twitch and Kick events through the real handlers. Serve `public/` locally, then run `node tests/scenarios.cjs` with Playwright installed.

`tests/stress.cjs` tries to break it: message floods, delete and ban storms, malformed Twitch and Kick data, HTML in names, layout-wrecking messages, gift bombs, out-of-range URL values, dropped, flapping and silently dead sockets (Twitch, Kick, 7TV), and a 40,000-message run that checks memory stays flat. Run it the same way.
