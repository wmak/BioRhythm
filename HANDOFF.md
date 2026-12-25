# BioRhythm: handoff

For a new Claude session picking up this project: how it works now, how to run and release it, and how William likes to work. History is in `git log`; what the app does for players is in the README.

## What this is

A Magic: The Gathering Commander life counter for phones. A static site (`index.html`, `app.js` and the modules in `app/`, `style.css`, `sw.js`) on GitHub Pages, and a sync server: one WebSocket per phone to a Cloudflare Worker with one Durable Object per game (`server/`). The server keeps the game (every player's counters and the Log) and carries out every change; phones show their own changes at once and send them. A phone can also be a **table display** in the middle of the table, showing every seat, with seats of its own for people without a phone.

## How it fits together

| File | What it holds |
|---|---|
| `server/game.js` | The game: players, counters, the Log, every change, rolls and picks, resets and reverts, kicks, a table's seating. |
| `server/room-core.js` | One room: connections, hellos and protocol version, budgets and limits, saving to storage. Shared by the Worker and the local test server. |
| `server/rules.js` | The counter rules (`CHANGES`, `validChange`, `applyChange`, limits), used by the server, the phone and the demo. |
| `server/worker.js`, `server/push.js` | The Worker, its per-network limiter, and Web Push for a break's call-back. |
| `app/serverroom.js` | The phone's connection: reconnects, pings, `welcome` snapshots. |
| `app/store.js` | The game as the phone knows it: the server's state plus its own changes still on their way (the outbox), and controls (reset, roll, kick…). |
| `app/sync.js` | Joining, leaving, my own changes, staying connected, `redraw()`. |
| `app/peers.js` | Everyone in the game: players, a table's seats, who's connected, seating order (`aroundTable`), removed players' damage (`goneSources`). |
| `app/player.js`, `app/table.js` | The player's screen and the table display. |
| `app/dice.js`, `app/log.js`, `app/menu.js`, `app/lobby.js`, `app/art.js`, `app/mana.js`, `app/qr.js` | Dice and picks; the Log and reverts; share sheet, menu and reset; the home page; colour, commanders and Scryfall art; mana and storm; the join QR. |
| `app/env.js` | Constants, demo and test switches, storage, cleaners for anything another phone sent. Imports nothing from the app. |

Rules that keep the modules working:
- A module's `let` is assigned only inside that module; others change it through a small function next to it (`setRoomCode`…).
- The modules import each other in circles. Code that runs while the page loads can only rely on `env`, `input` and `prefs`. A helper another module calls at load time must be a `function` declaration, not a `const` arrow.
- To add a kind of change: a rule in `CHANGES` and a check in `validChange` (`server/rules.js`). It then gets instant display, queuing offline, retries and reset/revert handling.

## Server and releases

- **Protocol:** `PROTOCOL` 3 in `server/room-core.js` and `PROTOCOL_VERSION` 3 in `app/serverroom.js`; the server refuses below `MIN_PV` (2) with `outdated`, and the phone offers a refresh. For a change old code can't read: deploy the server first, still accepting the old version, then the app; raise `MIN_PV` only once the app is live.
- **Deploys:** GitHub Pages publishes `main`. `.githooks/pre-push` deploys the Worker (`scripts/deploy-worker.sh`, from the commit being pushed) before a push to `main` of `origin` on GitHub that changes `server/`. It stops the push if that fails, or if `main` there has commits this checkout hasn't fetched (an older server would go live). Other repositories and `--dry-run` deploy nothing, and it says why. `SKIP_WORKER_DEPLOY=1` skips it once; the next push to `main` from the same checkout or its worktrees then deploys it. It keeps two notes in the git folder: `worker-deploy-skipped`, and `worker-deployed` (the last commit it deployed, in case GitHub refused that push). By hand: `scripts/deploy-worker.sh HEAD`, after `cd server && npx wrangler login` (William's Cloudflare login). The Worker is `wss://biorhythm-sync.dry-hall-a8a7.workers.dev` (`SYNC_URL` in `app/env.js`); `ALLOWED_ORIGINS` is `https://wmak.github.io`.
- **Check a server change under the real Worker before pushing it:** from `server/`, `npx --yes wrangler dev --local --ip 127.0.0.1 --port 8787 --var ALLOWED_ORIGINS:http://localhost:8090`, then open demo-server pages with `?sync=ws://127.0.0.1:8787` (from `localhost`, not 127.0.0.1). If it fails with `SQLITE_CANTOPEN`, the checkout's path is too long for its state folder: add `--persist-to` a short folder. Tabs of one browser share one player id, and the Worker won't take a faked one, so drive separate Playwright contexts. Errors: `POST /cdn-cgi/local/explorer/api/local/observability/query`.
- **Stored rooms:** a room's `meta` has `schema`; `upgrade()` runs before a room is read and is where a migration goes. Read stored values tolerantly.
- **A game that comes back** after its room was deleted is a new run, built from a phone's copy (`Game.fromSeed`). Changes and a New game say which run they were made in (`run`). One made in the copy's run, or in a game this one replaced, counts if nothing has been reset, reverted or restored since (`baseOf` in `server/game.js`). Until something else happens, a newer copy can still replace the game, and those changes are then made again in it (`carry`).
- **Limits to know:** a room stores about 100,000 rows a day on the free plan (a tap is a few); per network, 10 unknown codes a minute (then 10 minutes blocked, which also blocks reconnects from that network) and 20 new games an hour; rolls and picks at about one a second.
- **Usage counts:** the Worker writes one anonymous row per game made, player new to a game (phone or table), reset, and game ended (when its room is deleted, a day after the last activity) to the Analytics Engine dataset `biorhythm_usage` (`RoomCore.note`, `count` in `server/worker.js`). No code, name, id or address. Read them with `scripts/usage.sh [days] [daily|games|tables]` (needs `CLOUDFLARE_ACCOUNT_ID` and an API token with Account Analytics Read in `CLOUDFLARE_API_TOKEN`, never in the repo). Kept 3 months.
- **Not done:** anyone with the 6-character code can join (no room password).

## Recent work (2026-12-12 and 13, branch `claude/focused-clarke-erltj8`)

Needs the server deployed first (new `order` control, `spin` on rolls, a pick after every reset). An older server ignores them.
- **Commander damage:** a table seat shows a map of the table under its life, every commander's damage where that player sits; tapping it opens the seat's ⚔ ☠ panel. Damage from your own commander (an opponent took it): a small link adds a **Mine** tile on the phone, or an **Own** row in the table's panel, which stays while it's above 0. A removed player's damage still counts and shows greyed ("Ben · removed"), and can be changed.
- **Seating:** the table sends its seating clockwise (`order`); phones list opponents in that order. Rows of cards share out 2 and 3 (`rowSpans`).
- **After a reset** the server picks who goes first; it stays marked until anything else happens in the game.
- **Dice:** several dice in one roll; from the Menu the sheet stays open and each roll spins shorter, and the spin length goes with the roll so every phone stops together.
- **Limits per change:** life can move by the whole range in one change (a typed total, `set`); commander damage, poison and tax by 200 at most (`maxD`).
- **Join:** a Player | Table display toggle (remembered; being the table display sets it too), the code box joins on its 6th character (the cursor stays where it's put, so one character can be corrected, and a full box takes no more), the table shows its whole code and a join QR in the middle until the game starts. Tapping the QR copies the link; if it can't, the share sheet, or the link shown to copy by hand.
- **Rejoin after a kick asks first** ("You were removed from game …"): on reconnecting, by the game's link, and by Back to game. Only Join doesn't ask: pressing it is choosing to come back. A player whose phone was the table display and pressed Exit isn't asked either: nobody removed them, and they have their totals.
- **Back to game:** the home page offers the newest game of the last day that this phone still has (`backCode` in `app/lobby.js`, from `biorhythm:rooms`); leaving forgets it. Not in the demo, on a page opened by a game's link, or while the reason that game was refused is showing.
- **Start-up:** the module at the end of `index.html` imports `app.js`, then calls `appStarted()`. An error, and no start by the time the page has loaded, makes the script at its top reload once (remembered in `sessionStorage` and `history.state` until a start succeeds), then show `#start-failed`.
- **Left on purpose:** no "out" marker on opponents. Dice icons for rolls: options shown, William said leave it. The header is crowded: ask before adding to it.

## How to run things

- **Tests:** `npm test` (syntax check, then Playwright against the local server on port 8099, three quarters of the cores as workers, about 320 tests). Test pages use `?testroom`, which runs waiting timers 10 times faster (`ms()` in `app/env.js`; `?speed=1` for real speed). While working, run only the tests a change touches; the full suite runs on commit (`.claude/settings.json` and `.githooks/pre-commit` run it and block a failing commit; `git config core.hooksPath .githooks`). Never skip, delete or weaken a test to make it pass.
- **Flow tests** (only when asked, never in `npm test`): `npm run test:flow`, whole walks through the app at real speed on several phone sizes, checking for controls a tap would miss.
- **Demo:** `node scripts/demo-server.mjs` (port 8090, live reload), then http://localhost:8090/split.html for the table and two players side by side, or `?demo` / `?demo=table`. `npm run demo` opens phone-sized windows (macOS). The demo's game lives in the demo server (`scripts/demo-bots.mjs`) and persists between page loads. On a real phone: reach the demo server through an https address that forwards to it (a tunnel or reverse proxy) and start it with `DEMO_ORIGINS=<that address>` (https only; the `/__demo/*` test endpoints stay this machine's only). Its pages carry a `biorhythm-dev-server` meta tag, so the app treats them as local (demo, `?debug`, the demo server's sync over `wss`); the real site never has it.
- **`?debug`** (demo-server pages only): a readout of the page size, safe areas and recent events (`app/debug.js`).
- **npm lockfile:** never commit one that points at a private registry mirror. Regenerate it in a clean folder with `--registry=https://registry.npmjs.org/` and check it names no other registry.
- **Sentry** (`sentry.js`): off locally, in the demo and in tests (`?sentry` to try it). Nothing private is sent: every report goes through `hide` on its way out (`transport` in `sentry.js`), which drops element labels (they can name players), whatever follows ? or # in an address, and room codes; `dataCollection.userInfo: false` keeps IP addresses out. A name in the words of a log message isn't recognised, so never put one there. Before changing the SDK's version, record what the real one sends (`tests/monitoring.spec.mjs` uses a stand-in). Users are counted by a random id per browser (`biorhythm:sentryDevice`). The release is `release.js`, stamped with the commit's UTC time by `.githooks/pre-commit` (`scripts/stamp-release.sh`): commits made without the hooks keep the last one.

## William's preferences

- OLED pure-black UI, pastel player colours, thin coloured outlines, squarer buttons. One-tap controls: tap a tile's left or right half, hold for ±5.
- Short, plain-language reports. He reviews changes in the demo: keep the tab he's watching on split.html and test in another tab. When he's away from the screen, send pictures (mockups, screenshots) as files.
- Don't save screenshot files unless he asks.
- Commits and pushes only on his say-so in the current request. A push to `main` updates the live site.
- Respect Scryfall's API limits: autocomplete 10/s, `/cards/named` and `/cards/search` 2/s, 30 s back-off on 429. Credit artists.
