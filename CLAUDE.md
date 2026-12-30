# jexchat

Twitch, Kick and YouTube chat overlay for OBS. It's a static site in `public/` with no build step, plus Pages Functions in `functions/api/` and the legacy YouTube relay Worker in `workers/youtube/` (`ytlegacy=`). YouTube chat normally comes from Streamer.bot's local WebSocket server (`youtube=`). See `README.md` for the features and options.

- Verified API facts and hosting gotchas: `docs/NOTES.md`. Keep it current when an API fact changes.
- Connecting a new overlay to Streamer.bot, Twitch or Kick, with standalone code to copy: `docs/CONNECTIONS.md`. Update its field tables when a real event shows something different.
- Unfinished task state: `docs/handoffs/<task>.md` (format in `docs/handoffs/README.md`).

## Tests

Playwright and Chromium must be installed. CI runs all three suites on every pull request (`.github/workflows/tests.yml`).

```sh
python3 -m http.server 8765 -d public &   # serve the site; tests use BASE=http://localhost:8765
node tests/youtube-relay.mjs              # legacy YouTube relay (no browser)
node tests/scenarios.cjs                  # chat scenarios
node tests/stress.cjs                     # break-it checks
node streamerbot/build-import.mjs --check # Streamer.bot import matches system-message.cs (rebuild without --check)
```

- If `require('playwright')` fails, set `NODE_PATH` to the global node_modules (`NODE_PATH=$(npm root -g)`).
- Set `CHROME=/path/to/chrome` to use a specific browser.
- After a fix, add a test that would have caught the bug.
- `node tests/perf.cjs` measures CPU and main-thread time for idle and busy chat (not in CI, timings depend on the machine). Run it before and after anything that adds animations or filters.
