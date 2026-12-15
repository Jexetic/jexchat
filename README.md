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

It reads `twitch`, `kick` (and the manual Kick ids), `ignore` and `demo` from the options below, and always uses 7TV (with personal emotes), BTTV, FFZ and emote modifiers. Its own options:

| Option | Default | Meaning |
| --- | --- | --- |
| `emotesize` | 72 | Emote height in px |
| `speed` | 8 | Seconds an emote takes to cross the screen |
| `direction` | up | `up`, `down`, `left` (right to left), `right` (left to right) or `random` |
| `permsg` | 5 | Most emotes taken from one message |
| `maxemotes` | 60 | Most emotes on screen at once; extra ones are skipped |
| `sway` | 1 | Gentle side-to-side drift |
| `system` | 1 | Emotes from sub and resub messages |

## Use it

1. Open the site's homepage (the overlay builder; old `/create` links redirect there).
2. Enter your Twitch and/or Kick channel and pick your options. The preview updates as you go.
3. Copy the URL, then in OBS add **Sources → + → Browser** and paste it. 450 × 800 is a good start.

All settings live in the overlay URL, so you can keep several overlays with different looks.

### URL options

| Option | Default | Meaning |
| --- | --- | --- |
| `twitch` | | Twitch channel name |
| `kick` | | Kick channel name |
| `kickchatroom`, `kickchannel`, `kickuser` | | Manual Kick ids, only if the channel lookup is blocked |
| `size` | 20 | Font size in px. Emotes, badges and GIFs (up to 7× the font size tall) scale with it |
| `emotescale` | 1 | Emote size relative to the text (2 = twice as big). Lines with bigger emotes grow to fit them |
| `fade` | 30 | Seconds before a message fades out (0 = never) |
| `twitchicon`, `kickicon` | 0 | Twitch / Kick logo before names |
| `pronouns` | 0 | Show Twitch users' pronouns from [pronouns.alejo.io](https://pr.alejo.io/) |
| `hidelinks` | 0 | Replace links in messages with `[link]` |
| `censor` | 0 | Replace swear words and slurs with asterisks (endings like -ing or -ed stay visible; slurs are hidden whole) |
| `censorwords` | | Extra words to censor, comma separated (needs `censor=1`) |
| `ignore` | | Comma separated user names to hide |
| `demo` | 0 | Sample messages instead of live chat |

Everything else is fixed, and old URLs that still set removed options keep working (those options are ignored):

- Text has a 1px black outline.
- Up to 40 messages are kept. New messages fade in over 250ms. Deleted, banned and cleared messages vanish at once; messages hidden by `fade` fade out over 600ms.
- Subs, gifts, bits, raids, watch streaks, highlighted messages and channel point redeems with text are always shown, and stay on screen for at least 10 seconds: if chat would push one off the top sooner, it's pinned above the chat until the time is up (at most 3 at once).
- Always on: reply context, Twemoji, 7TV (emotes, zero-width, personal emotes, paints, badges), BTTV and FFZ (emotes, modifiers, badges), Twitch shared chat (chat only), Twitch chat GIFs, emote combos with the counter pop, and name shimmers for subs, VIPs and mods (7TV paints take priority).

## Deploy on Cloudflare Pages

1. In Cloudflare: **Workers & Pages → Create → Pages → Connect to Git**, pick this repo.
2. Build settings: framework preset **None**, build command empty, build output directory **`public`**.
3. Deploy. The `functions/` folder is picked up automatically.


## How it's put together

```
public/
  index.html        homepage = setup page (URL builder + live preview, copy button for Jexetic's overlay URL)
  overlay.html      the overlay OBS loads
  js/config.js      reads URL options
  js/render.js      builds rows, paints, zero-width stacking, removals
  js/seventv.js     7TV emotes, cosmetics, EventAPI live updates
  js/thirdparty.js  BTTV and FFZ emotes, modifiers, badges
  js/tokenize.js    turns text into emotes and applies modifiers
  js/twitch.js      Twitch IRC
  js/twitch-badges.js
  js/kick.js        Kick chat (Centrifugo, via the relay)
  js/net.js         fetch helpers: timeouts, retrying failed loads
  js/demo.js        sample messages for the preview
functions/api/
  kick/[slug].js    Kick channel lookup fallback
  kick/token.js     Kick chat guest token (relay; only for pages from this site)
  kick/ws.js        Kick chat socket pass-through (relay; only for pages from this site)
```

Data sources: Twitch IRC, Kick's chat and channel API, 7TV REST/GraphQL/EventAPI, BetterTTV, FrankerFaceZ, and api.ivr.fi for Twitch badges.

## Tests

`tests/scenarios.cjs` runs ~100 chat scenarios (deletions, timeouts, bans, clears, system messages, combos, options, animations, overflow, the generator) against the overlay in a headless browser, by feeding fake Twitch and Kick events through the real handlers. Serve `public/` locally, then run `node tests/scenarios.cjs` with Playwright installed.

`tests/stress.cjs` tries to break it: message floods, delete and ban storms, malformed Twitch and Kick data, HTML in names, layout-wrecking messages, gift bombs, out-of-range URL values, dropped, flapping and silently dead sockets (Twitch, Kick, 7TV), and a 40,000-message run that checks memory stays flat, and loads that fail at startup recovering later. Run it the same way.

Both run automatically on every pull request (GitHub Actions, `.github/workflows/tests.yml`).
