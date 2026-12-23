# Notes: verified APIs and testing

Facts the code depends on that aren't obvious from the code. Each was checked live in December 2026; check again before relying on one that may have changed.

## 7TV
- REST v3: `7tv.io/v3/users/{twitch|kick}/{platformUserId}` and `/v3/emote-sets/global`. An emote is zero-width when the active emote has `flags & 1` or its `data.flags & 256`.
- GraphQL v4 (`7tv.io/v4/gql`): `users.userByConnection(platform, platformId) { style { activePaintId activeBadgeId } personalEmoteSet { … } }`.
- GraphQL v3 (`7tv.io/v3/gql`) still serves `cosmetics(list: [ids]) { paints { function stops angle shape image_url repeat shadows } badges { host } }`.
- 7TV has no YouTube platform (v3 answers "invalid platform", v4 has no enum value). Never put YouTube users in the batched v4 query.

## Twitch
- Badges: `api.ivr.fi/v2/twitch/badges/global` and `/channel?login=` (CORS open, no auth).
- Built-in cheermotes: `d3aqoihi2n8ty8.cloudfront.net/actions/{prefix}/dark/animated/{tier}/{1|2|4}.gif`, tiers 1/100/1000/5000/10000. Only in messages with a `bits` tag. Custom channel cheermotes would need Helix and app keys.
- Gift bombs: a `submysterygift` with `msg-param-community-gift-id` covers the `subgift`s carrying the same id. With a mass count of 1, show the `subgift` line instead.
- Pronouns: `api.pronouns.alejo.io/v1/pronouns` and `/v1/users/{login}` (CORS open, 404 = none set).

## Kick
- Channel lookup: `kick.com/api/v2/channels/{slug}` (id, user_id, chatroom.id) works cross-origin from a browser.
- Chat: Centrifugo at `wss://realtime.us-east-1.platform.kick.com/connection/websocket`, with a guest token from `POST web.kick.com/api/v1/realtime/auth/connection {client_id}`. Both refuse origins other than kick.com, so the site relays them (`functions/api/kick/token.js`, `ws.js`). The old Pusher key was retired in October 2026.
- Event names arrive both with and without the `App\Events\` prefix.
- Badges: `identity.badges_v2` has image URLs but only global badges (levels, events). Roles, subscriber and sub gifter still come in `identity.badges` without images, so merge both. In v2, `selected: false` means owned but not shown, except `level`, which kick.com always shows. Role art is Kick's own SVGs in `public/img/kick/`.
- Shared resubs arrive as a `ChatMessageEvent` of type `celebration` (`metadata.celebration.total_months`).
- A refused chat subscription (an `error` with the subscribe id) leaves the socket open and pinging with no chat, so `kick.js` shows a notice and reconnects.
- Redeem (`user_input`) and Kicks gift (`message`) text goes through `kickFragments` in case it holds `[emote:…]` codes (not yet seen live, Dec 22).
- `functions/api/kick/[slug].js` uses `cacheTtlByStatus`: a plain `cacheTtl` would also cache Kick's error answers.
- Emotes can arrive glued to words (`[emote:1:KEKW]test`).

## BTTV and FFZ
- FFZ `modifier_flags` bits: 1 hidden, 2 flipX, 4 flipY, 8 growX, 16 slide, 32 arrive, 64 leave, 128 spin, 2048 rainbow, 4096 hyperRed, 8192 hyperShake, 16384 cursed, 32768 jam, 65536 bounce. Effect emotes live in non-default global sets.

## YouTube via Streamer.bot (`public/js/youtube.js`, Dec 17)
- The overlay connects to Streamer.bot's WebSocket server (default `ws://127.0.0.1:8080/`) and sends `{"request":"Subscribe","id":"jexchat","events":{"YouTube":[…]}}`. The reply carries the same `id` and `status: "ok"`. Events arrive as `{ timeStamp, event: { source: "YouTube", type }, data }`.
- On connect the server sends `{"request":"Hello", info, authentication?}`. `authentication` (salt, challenge) means a password is required; the overlay doesn't support one and tells the user to turn it off.
- Seen live (Streamer.bot 1.0.7, Dec 17): `Hello` has no `authentication` when it's off; the Subscribe reply is `{id, events, status: "ok"}`. A `Message` had `eventId: "LCC.…"` (the YouTube Data API message id), `parts: [{text}]` with no `type`, `emotes: []`, and `user` with `id` (UC…), `name`, `url`, `isOwner`… Deleting a message on YouTube's own chat page sent no `MessageDeleted` event; deleting it from Streamer.bot's chat window did, and the overlay removed it (Tyler's choice, Dec 17: leave it at that). A timeout given on YouTube's own chat page does arrive (`UserTimedout`) and removes that user's messages (Tyler, Dec 17).
- Other payload fields (from docs.streamer.bot schemas, not yet seen live): `Message` has `eventId`, `message`, `parts` (text parts `{type,text}`, emote parts `{type,text,source,imageUrl,zeroWidth}`) and `user` `{id, login, name, isOwner, isModerator, isSponsor, isVerified}`. `SuperChat`/`SuperSticker` have `amount` (formatted), `tier`, `message` / `sticker.imageUrl`. `NewSponsor` has `levelName`, `isUpgrade`; `MemberMileStone` `months`, `levelName`, `message`; `MembershipGift` `count`, `tier`. `UserBanned`/`UserTimedout` have `targetUser`. `MessageDeleted` has no published schema: the code tries `messageId`, `targetMessageId`, `deletedMessageId`. Check these against a live event when YouTube chat misbehaves.
- No member badge images or name colours come from Streamer.bot; members get the green name colour only.
- Its connection notices use the platform name "Streamer.bot" (`setStatus` in render.js drops "chat" for it): "Connected to Streamer.bot (host:port)". Streamer.bot accepting the subscription doesn't prove it is connected to YouTube (Tyler, Dec 17).
- `ws://127.0.0.1` from the https site is allowed (loopback isn't mixed content). Only overlays on the PC running Streamer.bot get YouTube chat.

## System messages from Streamer.bot (Dec 18)
- `CPH.WebsocketBroadcastJson(json)` reaches clients subscribed to `General: ["Custom"]` as `{ event: { source: "General", type: "Custom" }, data: <the JSON, parsed> }` (Streamer.bot client docs, custom-events guide; not yet seen live). `handleCustom` in youtube.js also accepts `data` as a JSON string, in case `WebsocketBroadcastString` sends it that way.
- The overlay shows only `{"jexchat": "system", "text": "..."}` as a connection-style notice (`notice("streamerbot", text)` in render.js, class `msg notice streamerbot`; Tyler, Dec 18: subtle like connection messages, same height, not highlighted or pinned; yellow text #ffd600, no box). Only the chat overlay (and dock) subscribes; `connectYouTube(addr, { youtube, system })` in overlay.js. Alerts and the emote wall still subscribe to YouTube only.
- Import string (`streamerbot/system-message.sb`, built by `streamerbot/build-import.mjs` from `system-message.cs`): base64("SBAE" + gzip(export JSON)). Execute C# Code is sub-action type 99999 with the source (CRLF) base64 in `byteCode`. JSON shape copied from a public real 1.0.4 export (github 404droidsnotfound/streamerbot-soclip `tools/build-install-sb.ps1`); not yet imported into a real Streamer.bot (Dec 18).
- `config.streamerbot` is the address the chat overlay connects to: set by `youtube=1` or by `streamerbot` alone (`streamerbot=1` = default address). `config.youtube` still says whether to subscribe to YouTube.

## Channel point redeems (Dec 23)
- Twitch chat only carries redeems with typed text, as a message with `custom-reward-id` and no reward name. With `twitch=` set and Streamer.bot connected, the chat overlay also subscribes to `Twitch: ["RewardRedemption"]` (docs.streamer.bot schema, not yet seen live): `redemptionId`, `userInput`, `user` and `broadcaster` `{id, login, name}`, `reward` `{id, title, …}`; all nullable.
- A redeem with text comes both ways, in either order. The chat message makes the row at once; Streamer.bot's event only supplies the name (`nameReward` in render.js, keyed by reward id, which should equal `custom-reward-id`), so nothing shows twice.
- No redeem is pinned or shown in the alerts overlay (Tyler, Dec 23): the event lines are `noPin`, and `highlight: "redeem"` is skipped in `insertRow` (render.js) and `hooks.message` (alerts.js).
- Without Streamer.bot, Twitch redeems with text are highlighted without a name and plain ones don't show.

## Legacy YouTube relay (`workers/youtube/`, `ytlegacy=`)
- Kept (Tyler, Dec 17) as a URL-only fallback next to Streamer.bot; client in `public/js/youtube-legacy.js`. `ytlegacy` wins when both it and `youtube` are set.
- A Durable Object per channel polls YouTube's web chat (`youtubei/v1/live_chat/get_live_chat`) every 2s and fans out to every open overlay. It stops when no sockets are left.
- The Worker's entry module may export only handlers. Exporting constants broke workerd.
- Pages can't define Durable Objects, so the root `wrangler.toml` binds `YOUTUBE_CHAT` to the separate `jexchat-youtube` Worker. Deploy the Worker first: a Pages deploy fails while the binding names a Worker that doesn't exist.
- Workers Builds deploys only from main. PR preview builds of the Worker always fail (a red check, harmless).
- Only the channels in `YOUTUBE_CHANNELS` (root `wrangler.toml` `[vars]`) may use the relay.
- Cloudflare free plan: 100k requests a day, and Durable Objects at 13,000 GB-s a day. Connecting a WebSocket counts as one request.

## Hosting
- Cloudflare Pages from main with no build step; the output directory is `public`.
- Branch previews are at `claude-<branch>.jexchat.pages.dev`.
- `chat.jexetic.com` serves JS with `max-age=14400`, because the zone's Browser Cache TTL overrides `_headers`. `jexchat.pages.dev` honours `no-cache`, so live-check new code there. In OBS, use "Refresh cache of current page".

## Overlay options
- All URL options are read once in `public/js/config.js` into `config`. Options on the setup page also need a default in `DEFAULTS` (the setup page reads it); URL-only options (`dock`, `pin`, `streamerbot`, `ytlegacy`) skip `DEFAULTS` and the setup form.
- `youtube` is on the setup page as a checkbox (`DEFAULTS.youtube = false`, writes `youtube=1`), but `config.youtube` is the Streamer.bot address string, not a boolean (scenario 16 compares it with `!!`).
- Document every option in the README options table, and mark URL-only ones.
- Dock auto-scroll (`render.js` top, Dec 16): only user input (wheel up, Up/PageUp/Home keys, a scroll while the pointer or a finger is down) stops following; reaching within 40px of the bottom resumes it. Don't infer a scroll up from `scrollTop` alone: the combo count's pop (`transform: scale(1.6)`) sticks out past the bottom and shrinks back, which clamps `scrollTop` up, and with new rows already added that read as the user scrolling away. Tests that scroll up must send a wheel event first. The `ResizeObserver` watches `#chatbox` as well as `#chat`, because a poll card or a shorter window shrinks only the box (Dec 23).
- Event pinning lives in `public/js/render.js`: `insertRow` stamps `data-pin-until` on events (`PIN_TIME` = `config.pin`, 0 = never), `checkPins` moves them into `#pins` when they reach the top (at most `PIN_MAX` = 3). Dock mode never pins.
- Combos (Tyler, Dec 22): highlighted messages never start or join one, except first-time chatters.
- Bans and timeouts (Tyler, Dec 22): `.sys` rows stay but lose their `.name-line` (the text the user typed), in chat and alerts.
- Swear filter (Tyler, Dec 22): "ass" is allowed; "asshole" isn't.
- Polls live in `public/js/poll.js`, called from `addMessage` after the ignore check (so hooks pages and ignored bots never run or vote in them). Who may run one comes from `roles.mod` / `roles.owner` (owner = Twitch `broadcaster` badge, Kick `broadcaster` badge, YouTube owner). The card is the first child of `#pins` but isn't a `.msg`, so `checkPins` skips it; keep it that way if pinning changes.
- Dock links: `appendLinked` in `public/js/render.js` wraps `LINK` matches (from `filter.js`) in `<a target=_blank>` only when `config.dock`; `hidelinks` runs first, so `[link]` wins.
- Test branch (Tyler, Dec 23): one small dark drop shadow replaces the black outline. `--shadow` in `public/css/overlay.css` `:root` scales with the font size (`--o` = font-size/20) and is used as `text-shadow` on text (twice, since thin letters cast a fainter shadow) and as a `drop-shadow` filter on logos, badges, pronouns, emoji and `.emote-stack`. 7TV-painted names keep only their own shadows, GIFs keep their older fixed-px shadow, and the emote wall has none. Alerts share it. Weights went up a step to suit (text 600, names 700). Platform logos have the box and 4px gap of a badge; the Kick logo gets .05em padding because Kick's badge art fills only 18 of its 20px. Before this, text and logos had a 1px outline and badges/emotes had nothing (Dec 16). CPU against the outline (two runs each, headless software paint, % of a core): busy chat 14-20 vs 17-20, 50 msg/s flood 28-34 vs 35-36, 40 animated emotes idle 8-10 vs 8-9, animated emotes at 10 msg/s 26-30 vs 24-27 (main thread about 20ms/s more). Shadows don't take part in layout, so rows stay whole pixels (stress test 5b).

## Vertical alignment (checked Dec 16)
- Inline things in a chat line (emotes, badges, emoji, platform icons, pills, pronouns) are all placed with `vertical-align`; there are no margin or `top` nudges for alignment.
- They use numeric offsets, not `vertical-align: middle`, on purpose: `middle` centres on half the x-height, which in Roboto at line-height 1.6 is about 0.09em (1.7px at size 20) below the line's middle. With `middle` at emotescale 1, emotes sit 1.7px low and every emote line grows from 32px to 33.7px. At larger emote scales the two give the same result.
- `.emote-stack::before` gives the stack a fixed baseline so `--emote-va` also centres capped wide emotes, which are shorter than `--emote-h`. `middle` wouldn't need it, but has the problem above.
- Every row must be a whole number of pixels tall (Dec 16). The chat is bottom-anchored, so one fractional row (a reply line was 51.28px) puts every row above it on a fraction of a pixel. Images and text round to the pixel grid differently there, so badges hopped 1px against their name as chat scrolled. `overlay.css` rounds `--line-px`, `--emote-h`, `--emote-va`, the reply/note line height and the combo emote with CSS `round()` (Chromium 125+, so OBS 31+; Tyler doesn't support older OBS). Chromium puts a line's text on whole pixels, so `--emote-va` must be whole pixels too or an emote pokes 0.2px out of the line at sizes like 22. Emotes wider than 3:1 and GIFs wider than the overlay get their height from their shape, so they need rounding too: capped emotes in CSS, GIFs when they load in `render.js` (Dec 22). An emoji in a reply's quoted text is made exactly as tall as that small line for the same reason (Dec 23). Stress test 5b checks every kind of row, plus the poll card, at 4 sizes and 4 emote scales; add new kinds of row or inline image there, in shapes that would come out fractional.
- Shifts left alone (checked frame by frame, Dec 23): things that load late can still move rows. A GIF adds its height when it first loads, a long line can rewrap when a badge or emote first loads, and at emotescale above 1 a failed emote, a very wide emote's first load or a late personal 7TV emote changes the line's height.

## Right-to-left names (Dec 22)
- `.name` and `.reply-user` have `unicode-bidi: isolate`. Without it, an Arabic or Hebrew name pulls a message that starts with a number or more right-to-left text to its left. Isolating the name alone is enough; the message text doesn't need it. Any new inline element that shows a name before typed text needs it too (scenario 19).

## Testing
- See `CLAUDE.md` for the commands.
- The cloud container can't reach 7TV, Kick, ivr.fi, Twitch IRC or YouTube's innertube, and has no Streamer.bot. Tests mock them; live checks happen in a real browser.

## Performance (measured Dec 20, `tests/perf.cjs`)
- JS and memory are light: about 1ms of script per message, the DOM stays near 300-400 nodes (40 rows), and the heap stays flat over 40,000 messages (stress test 10). Every cache and id set is capped (`seenIds` 2000, `deletedIds` 500, pronouns 3000, 7TV users forgotten after `FORGET_AFTER`). The only intervals are `checkPins` (500ms), the poll tick while a poll runs, and socket watchdogs.
- 7TV paints are static (background-clip text and drop-shadow filters), so they cost nothing while chat is still and little more than plain names while it moves.
- The sub/VIP/mod name shimmer (a moving gradient on the name) was the one heavy thing, so Tyler removed it (Dec 20); subs, VIPs and mods now get plain names. It was a `background-position` animation, which the compositor can't run, so every shimmer restyled and repainted every frame. With 40 sub rows on screen and quiet chat the browser used about 40% of a core and 105ms of main-thread time a second, against 1% and 3ms without it (headless Chromium, software paint). `will-change`, running only the newest 8 and one shared `@property` animation didn't help; `steps(60)` only halved it.
- Any infinite CSS animation on chat rows costs that much per frame. Check new ones with `tests/perf.cjs` before adding them. (FFZ modifier effects like rainbow and spin are the only ones left, and only on the emotes that use them.)

## Other overlays (emote wall, alerts)
- They reuse the Twitch, Kick and YouTube connections through `hooks` in `render.js`. When a hook is set, render.js hands over the raw message and skips its own duplicate-id check, ignore list and early-delete tracking, so the page must do those itself (see `js/alerts.js`).
- "Pinned" in chat means: system events without `noPin`, and highlighted messages except `highlight: "first"` and `"redeem"`. `js/alerts.js` uses the same rule; keep them in step if pinning changes.
- The alert box look is `css/alerts.css` only, on top of the event colours (`--accent`) in `overlay.css`; never change `overlay.css` for it. The icon block (`.alert-icon`) is absolutely placed, not a wrapper around the text, because `applyCosmetics` looks for `.line` / `.name-line` as direct children of the row.
- Amounts for the alerts' minimums: Twitch cheers carry `bits` on the addMessage data, Kick gifts carry `kicks` on the addSystem data (chat ignores both).
- They have no `#chat`/`#pins`, so render.js's chat-only code is guarded by `if (chat)` / `if (pins)`.

## Generator pages (Dec 19)
- The generator pages (`index.html`, `create/*.html`, `dock.html`) share `public/css/setup.css`, styled after jexetic.com (repo `Jexetic/jexetic.com`, `public/index.html`): `#0e0e13` page, drifting blue glow, glass cards, Lato, Press Start 2P title, frosted light-blue pill buttons. Overlay CSS/JS never loads it. Bump its `?v=` in all four pages when it changes.
