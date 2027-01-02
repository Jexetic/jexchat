# Notes: verified APIs and testing

Facts the code depends on that aren't obvious from the code. Each was checked live in December 2026; check again before relying on one that may have changed.

## 7TV
- REST v3: `7tv.io/v3/users/{twitch|kick}/{platformUserId}` and `/v3/emote-sets/global`. An emote is zero-width when the active emote has `flags & 1` or its `data.flags & 256`.
- GraphQL v4 (`7tv.io/v4/gql`): `users.userByConnection(platform, platformId) { style { activePaintId activeBadgeId } personalEmoteSet { … } }`.
- GraphQL v3 (`7tv.io/v3/gql`) still serves `cosmetics(list: [ids]) { paints { function stops angle shape image_url repeat shadows } badges { host } }`.
- 7TV has no YouTube platform (v3 answers "invalid platform", v4 has no enum value). Never put YouTube users in the batched v4 query.

## Twitch
- Badges: `api.ivr.fi/v2/twitch/badges/global` and `/channel?login=` (CORS open, no auth). The global subscriber badges are only versions 0 to 6 (Dec 30), so month badges like `subscriber/12` need the channel lookup; the demo has no channel and must use `subscriber/0`.
- Built-in cheermotes: `d3aqoihi2n8ty8.cloudfront.net/actions/{prefix}/dark/animated/{tier}/{1|2|4}.gif`, tiers 1/100/1000/5000/10000. Only in messages with a `bits` tag. Custom channel cheermotes would need Helix and app keys.
- Gift bombs: a `submysterygift` with `msg-param-community-gift-id` covers the `subgift`s carrying the same id. With a mass count of 1, show the `subgift` line instead.
- Pronouns: `api.pronouns.alejo.io/v1/pronouns` and `/v1/users/{login}` (CORS open, 404 = none set).

## Kick
- Channel lookup: `kick.com/api/v2/channels/{slug}` (id, user_id, chatroom.id) works cross-origin from a browser.
- Chat: Centrifugo at `wss://realtime.us-east-1.platform.kick.com/connection/websocket`, with a guest token from `POST web.kick.com/api/v1/realtime/auth/connection {client_id}`. Both refuse origins other than kick.com, so the site relays them (`functions/api/kick/token.js`, `ws.js`). The old Pusher key was retired in October 2026.
- The guest token lasts 45 minutes (`ttl` 2699 in the connect reply, seen live Dec 25). `kick.js` connects a second socket a minute before it ends and drops the old one only when the new one's chat subscription is confirmed, so no chat is lost.
- An `unsubscribe` push for the chat channel would leave the socket open with no chat, so `kick.js` reconnects (from Centrifugo's protocol; never seen from Kick).
- Text typed with a redeem or Kicks gift goes in `addSystem`'s `typed` with the sender's `userKey`, so it gets 7TV emotes and a ban removes it. `RewardRedeemedEvent` is expected to carry `user_id` (not yet checked live).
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
- No YouTube badges are shown (owner, mod, verified), only the platform logo (Tyler, Dec 30: off until he improves them). The role name colours stay. The old art is still in `public/img/youtube/`, and reverting this change brings the badges back.
- Its connection notices use the platform name "Streamer.bot" (`setStatus` in render.js drops "chat" for it): "Connected to Streamer.bot (host:port)". Streamer.bot accepting the subscription doesn't prove it is connected to YouTube (Tyler, Dec 17).
- `ws://127.0.0.1` from the https site is allowed (loopback isn't mixed content). Only overlays on the PC running Streamer.bot get YouTube chat.
- OBS 33 (Oct 2026) moved to Chromium 150, which has Local Network Access checks. obs-browser turns them off for WebSockets (`LocalNetworkAccessChecksWebSockets` in its `browser-app.cpp`, checked Dec 25) and calls that temporary, so look there first if Streamer.bot stops connecting in OBS. Normal Chrome (147 and later) may ask for permission instead, for example in the dock.

## System messages from Streamer.bot (Dec 18)
- `CPH.WebsocketBroadcastJson(json)` reaches clients subscribed to `General: ["Custom"]` as `{ event: { source: "General", type: "Custom" }, data: <the JSON, parsed> }` (Streamer.bot client docs, custom-events guide; not yet seen live). `handleCustom` in youtube.js also accepts `data` as a JSON string, in case `WebsocketBroadcastString` sends it that way.
- The overlay shows only `{"jexchat": "system", "text": "..."}` as a connection-style notice (`notice("streamerbot", text)` in render.js, class `msg notice streamerbot`; Tyler, Dec 18: subtle like connection messages, same height, not highlighted or pinned; yellow text #ffd600, no box). Only the chat overlay (and dock) subscribes; `connectYouTube(addr, { youtube, system })` in overlay.js. The emote wall subscribes to YouTube only, alerts to YouTube and follows.
- Import string (`streamerbot/system-message.sb`, built by `streamerbot/build-import.mjs` from `system-message.cs`): base64("SBAE" + gzip(export JSON)). Execute C# Code is sub-action type 99999 with the source (CRLF) base64 in `byteCode`. JSON shape copied from a public real 1.0.4 export (github 404droidsnotfound/streamerbot-soclip `tools/build-install-sb.ps1`); not yet imported into a real Streamer.bot (Dec 18).
- `config.streamerbot` is the address the chat overlay connects to: set by `youtube=1` or by `streamerbot` alone (`streamerbot=1` = default address). `config.youtube` still says whether to subscribe to YouTube.

## Twitch reward names (Dec 23)
- Twitch chat only carries redeems with typed text, as a message with `custom-reward-id` and no reward name. With `twitch=` set, the chat overlay also subscribes to Streamer.bot's `Twitch: ["RewardRedemption"]` and uses only `reward.id` and `reward.title`: `nameReward` (render.js) labels the chat rows with that `custom-reward-id`, whichever arrives first, and remembers the name.
- Don't read the viewer from that event. PR 62 did and showed "Someone redeemed" live (reverted in PR 64): docs.streamer.bot describes `user {id, login, name}` and `userInput`, but the types in npm `@streamerbot/client` 2.0.2 have flat `user_name`, `user_input`. `reward {id, title}` is the same in both. The real payload is still unchecked.
- Redeems without text stay hidden (Tyler, Dec 23).

## YouTube relay (removed Dec 30, Tyler)
- `ytlegacy=`, its Pages Function and the Worker's code (`workers/youtube/`) are gone from the repo; Streamer.bot is the only YouTube source. The deployed `jexchat-youtube` Worker, its Durable Object storage and its Git build were deleted from Cloudflare the same day. Old URLs that still carry `ytlegacy` load without YouTube chat. The code is in git history before that date.

## Hosting
- Cloudflare Pages from main with no build step; the output directory is `public`.
- Branch previews are at `claude-<branch>.jexchat.pages.dev`.
- The `jexetic.com` zone's Browser Cache TTL (4 hours) overrides `_headers`, so a Cloudflare cache rule for `chat.jexetic.com` (Dec 23) makes browsers follow the site's own `no-cache`: files are checked on every load (304 when unchanged), so a deploy shows up right away. Without the rule, browsers ran new HTML with old JS and CSS (new setup fields that did nothing). Check with `curl -sI https://chat.jexetic.com/js/config.js`: it must say `cache-control: no-cache`. If OBS still shows old code, use "Refresh cache of current page".

## Overlay options
- All URL options are read once in `public/js/config.js` into `config`. Options on the setup page also need a default in `DEFAULTS` (the setup page reads it); URL-only options (`dock`, `pin`, `combos`, `streamerbot`) skip `DEFAULTS` and the setup form.
- `youtube` is on the setup page as a checkbox (`DEFAULTS.youtube = false`, writes `youtube=1`), but `config.youtube` is the Streamer.bot address string, not a boolean (scenario 16 compares it with `!!`).
- Document every option in the README options table, and mark URL-only ones.
- Dock auto-scroll (`render.js` top, Dec 16): only user input (wheel up, Up/PageUp/Home keys, a scroll while the pointer or a finger is down) stops following; reaching within 40px of the bottom resumes it. Don't infer a scroll up from `scrollTop` alone: the combo count's pop (`transform: scale(1.6)`) sticks out past the bottom and shrinks back, which clamps `scrollTop` up, and with new rows already added that read as the user scrolling away. Tests that scroll up must send a wheel event first. The `ResizeObserver` watches `#chatbox` as well as `#chat`, because a shorter window shrinks only the box (Dec 23).
- Event pinning lives in `public/js/render.js`: `insertRow` stamps `data-pin-until` on events (`PIN_TIME` = `config.pin`, default 0 = never; off by default since Dec 23, Tyler), `checkPins` moves them into `#pins` when they reach the top (at most `PIN_MAX` = 3). Dock mode never pins.
- Combos (Tyler, Dec 22): highlighted messages never start or join one, except first-time chatters. On by default; `combos=0` turns them off (Dec 23).
- Bans and timeouts (Tyler, Dec 22): `.sys` rows stay but lose their `.name-line` (the text the user typed), in chat and alerts.
- Swear filter (Tyler, Dec 22): "ass" is allowed; "asshole" isn't.
- Chat polls (`!poll`, PR 48) were removed on Dec 30 at Tyler's request. The poll alerts in `/alerts` are separate and stay.
- Dock links: `appendLinked` in `public/js/render.js` wraps `LINK` matches (from `filter.js`) in `<a target=_blank>` only when `config.dock`; `hidelinks` runs first, so `[link]` wins.
- The outline width lives in `public/css/overlay.css` `:root`: `--o` = font-size/20 (1px at size 20) for text, gradient names and platform logos. Badges and emotes have no outline or shadow (Tyler, Dec 16; he tried 2px text and outlined badges/emotes and went back). GIF shadows are fixed px.

## Vertical alignment (checked Dec 16)
- Inline things in a chat line (emotes, badges, emoji, platform icons, pills, pronouns) are all placed with `vertical-align`; there are no margin or `top` nudges for alignment.
- They use numeric offsets, not `vertical-align: middle`, on purpose: `middle` centres on half the x-height, which in Roboto at line-height 1.6 is about 0.09em (1.7px at size 20) below the line's middle. With `middle` at emotescale 1, emotes sit 1.7px low and every emote line grows from 32px to 33.7px. At larger emote scales the two give the same result.
- `.emote-stack::before` gives the stack a fixed baseline so `--emote-va` also centres capped wide emotes, which are shorter than `--emote-h`. `middle` wouldn't need it, but has the problem above.
- One-time emote entrances (Tyler, Dec 31): only with `jexmotes=1` in the URL (Tyler, Jan 1), which covers every emote in the list. `ENTRANCES` in render.js maps an emote name (exact, any provider) to a class on its stack, and overlay.css has the animation. To add one, add an entry and a keyframe. Moving a row in the DOM or redrawing its text restarts CSS animations, so the rule is limited to `#chat .text` and `refreshUser` strips the class from older rows. Animate `scale`/`translate`/`rotate`, not layout. Not in combos, the emote wall or alerts. Cinema (`hands-up`) moves only part of the picture: the image is clipped to the head and body, and `::after` draws the same image clipped to the arms. Those clip-paths fit Tyler's 260x128 picture only, so another image under the same name would be cut in the wrong places. True (`hand-raise`) works the same way but turns its hand, so the stack's own clip-path hides it below the emote; cut for Tyler's 172x128 picture.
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
- "Pinned" in chat (only with `pin=` set) means: system events without `noPin`, and highlighted messages except `highlight: "first"`, `"redeem"` and `"highlighted"` (Tyler, Dec 23: no redeems in pins or alerts, and Highlight My Message is a channel point redeem too; Kick's are `noPin`). `js/alerts.js` uses the same rule whatever `pin` is; keep them in step if pinning changes.
- The alert box look is `css/alerts.css` only, on top of the event colours (`--accent`) in `overlay.css`; never change `overlay.css` for it. The icon block (`.alert-icon`) is absolutely placed, not a wrapper around the text, because `applyCosmetics` looks for `.line` / `.name-line` as direct children of the row.
- Alerts themes (Tyler, Jan 2): `theme=box` is the original look and the default; `theme=nobox` is only the image and outlined text, all of it in the last block of `css/alerts.css`. Both build the same row. Check box changes against both.
- Alerts `font=` loads from Google's older `css?family=Name:300,400,700` endpoint: it sends the weights a font has, while `css2` answers 400 if one is missing. Names are case-sensitive on both (`bebas neue` is a 400).
- Alert images (`img…` options, Tyler, Dec 23: pasted links, above the box): `ALERT_TYPES` in `js/alerts.js` maps event kinds to types; add new kinds there. The image is a sibling of the row, not inside it. Chromium never replays a play-once GIF from the same URL (not even after a gap or with a new `#fragment`), so each alert gets a fresh `blob:` URL, or the plain link when the host sends no CORS header. Discord attachment links expire after about 24 hours, so they don't work for this.
- Alerts have no sound: `snd…` and `vol…` options existed from Dec 23 to Dec 30, when Tyler had them removed. Old URLs that still carry them work, silently.
- Twitch charity donations arrive in chat as USERNOTICE `msg-id=charitydonation` (not in Twitch's docs; taken from twitch4j and other open-source parsers on Dec 23, never seen live here). The alert uses its `system-msg` as is. Its icon and colour live in `alerts.js` and `alerts.css`, so chat is unchanged.
- Every alert type is off until its option is on (`sub=1`, `gift=1`…; Tyler, Dec 23, knowingly breaking older URLs). An event kind missing from `ALERT_TYPES` never shows. A new type needs its on and image options in `ALERT_DEFAULTS`, and a block of fields in `create/alerts.html`.
- Follow alerts (Dec 25) come from Streamer.bot's `Twitch.Follow` and `Kick.Follow` (`follows` option of `connectYouTube`), for the channels in the URL. The follower is `targetUser {id, login, name}` on Twitch and `user {id, login, name}` on Kick: docs.streamer.bot and nuttylmao/nutty.gg's public overlays agree. npm `@streamerbot/client` 2.0.2 types say flat `user_name`, so that is the fallback. Not yet seen live here. No name means no alert (never "Someone"). Its heart and the charity alert's are plain white symbols like the sub star (Tyler, Dec 25). A bare "♥" becomes a red Twemoji image, which this container can't show because its CDN (cdn.jsdelivr.net) is blocked: mock that host before judging emoji in screenshots.
- The alerts demo (`startAlertDemo` in `js/demo.js`) plays one event of every type that is on, those with an image first. A new type needs an event there; the scenario test fails without one.
- Amounts for the alerts' minimums: Twitch cheers carry `bits` on the addMessage data, Kick gifts carry `kicks` on the addSystem data (chat ignores both).
- They have no `#chat`/`#pins`, so render.js's chat-only code is guarded by `if (chat)` / `if (pins)`.
- Poll and prediction alerts (Dec 30) come from Streamer.bot's Twitch `PollCreated/Completed/Terminated` and `PredictionCreated/Locked/Completed/Canceled`, and YouTube's `PollStarted/PollClosed` (with `youtube=1`). docs.streamer.bot has no schema for the Twitch ones: the fields (`title`, `choices[].votes`, `outcomes[].users/channel_points`, `winning_outcome_id`) are from npm `@streamerbot/client` 2.0.2, whose types were wrong for redeems and differ from the docs for follows. Not yet seen live: check them against a real poll and prediction. `PollTerminated` is typed `undefined` there; the code expects the same shape as `PollCompleted`. Events without a title (or a result without a winner) show nothing and log a console warning.
- `…Updated` events (one per batch of votes) are left out on purpose: they would flood the queue. Kick has no poll events in Streamer.bot.

## Generator pages (Dec 19)
- The generator pages (`index.html`, `create/*.html`, `dock.html`) share `public/css/setup.css`, styled after jexetic.com (repo `Jexetic/jexetic.com`, `public/index.html`): `#0e0e13` page, drifting blue glow, glass cards, Lato, Press Start 2P title, frosted light-blue pill buttons. Overlay CSS/JS never loads it. Bump its `?v=` in all five pages when it changes.
- `index.html` is a card per page in `create/` (chat is `/create/chat`, since Dec 23). A new generator needs a card there; scenario 14b fails if one has none. `/dock` works but has no card (Tyler, Dec 30).
- The separate emote combos overlay (`/combos`, `/create/combos`) was removed Dec 30 (Tyler). Combos inside chat stay. There is no `404.html`, so Cloudflare Pages answers removed addresses with the homepage: an old `/combos` source left in OBS shows that.
