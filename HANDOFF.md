# BioRhythm — handoff (2026-12-12)

Read this first if you're a new Claude session picking up this project. It's everything needed to carry on without the earlier conversation.

## What this is

BioRhythm is a Magic: The Gathering Commander life counter. It's a static site (`index.html`, `app.js` plus the modules in `app/`, `rules.js`, `sentry.js`, `style.css`, `sw.js`). Each phone owns its own life total and syncs through a small sync server: one WebSocket per phone to a Cloudflare Worker with one Durable Object per game (`server/`). Until 2026-12-10 it was peer to peer (Trystero over WebRTC); that's gone, and older sections below describe it. A phone can also be a **table display** that shows every seat. Features include a 1v1 ledger mode, commander damage (taken and dealt, partners), poison, tax, breaks with a call-back, dice and random picks, Log revert and reset-undo, and Scryfall commander art search.

## 2026-12-12 session (branch `claude/focused-clarke-erltj8`)

**Deploy the server first:** protocol 3 (`PROTOCOL` in `server/room-core.js`, `PROTOCOL_VERSION` in `app/serverroom.js`). The app refuses an older server ("serverold"), so the Worker must be live before Pages republishes (the `pre-push` hook does this on pushes to `main` that change `server/`). `MIN_PV` stays 2: older phones keep working.

- **Rejoin after a kick asks first:** a phone removed while asleep that reopens the game gets `kicked {away: true}` and is asked "You were removed from game …" (Join again / Not now). Join, an invite link and the table's join send `hello {rejoin: true}`. pv 2 phones still come back by themselves. A first visit by invite link isn't asked. (Supersedes "Not a ban" in the Kick note below: still not a ban, but no silent return.)
- **Life changes:** one change may move a counter by the whole life range (`MAX_D` in `server/rules.js`, was 200). A life change can carry `set: N` (a total typed in): the server makes life exactly N, whatever changed it meanwhile; `d` is still sent for the Log (and for an old server, which adds it). Menu → **Set life total** uses it (−999 to 9999). Life itself is −999 to 9999; 999 is only the starting-life limit.
- **Commander art:** × to clear the search; a **Commanders only** box (on by default, `is:commander`); the sheet lifts the search above the keyboard; tapping the art's right half goes to the next unique artwork, left half back (`artPrints`: one per illustration, high-res and plain printings first).
- **Name & commander** (was "Your look") holds One / Partners (gone from the Menu and the home page). Colours: two rows of 8, then More colours…; the second row of 8 was replaced with more distinct pastels (`MORE_COLORS`, old picks move to the new one in the same place).
- **Smaller fixes:** my own life delta no longer lags a tap behind; the connection page says "Everyone else is asleep or gone" when it is; Menu lost its stray "Game" heading; Roll: coin on its own row; times are 24-hour; ↺ is no longer in the phone header (Menu only; the table display keeps it); opponent − and + sit level with the number; totals of 3+ characters are drawn smaller (`setLife`); partner labels use short names (`shortCmd`, checked against all 3,925 Scryfall commanders; " of " is never cut, partners with the same short name show full names) and partner counters are 44 px tall on screens 700 px or taller; the in-app question box has the app's input style, and a box opened right after another is no longer cancelled by the first one's close.
- **Left on purpose:** no "out" marker on opponents (William doesn't want one). The 1v1 screen, table seats and the Mana & storm life don't shrink long totals yet. Dice-on-icon for rolls: options were shown, William said leave it.

## Sync server (branch `server-sync`, 2026-12-10): read this first

William decided to move sync to a server and remove peer-to-peer in the same change, with no fallback. Built on branch `server-sync`, not yet merged or deployed. **The live site must not switch until the Worker is deployed and two real phones (one on mobile data, one on office Wi-Fi) have played a game through it.**

- **`server/room-core.js`:** the room, as plain JS shared by the Worker and the local test server. It holds:
  - shared states, stamped by the server (`max(now, last+1)`);
  - each connected player's own states, dropped when they disconnect (as Trystero did; the app still remembers sleeping players itself);
  - actions, and requests and replies addressed by user id.

  It also enforces message size and a per-connection budget.
- **Ids:** each browser keeps a random secret (`biorhythm:secret`), and the user id is base62(SHA-256(secret)), 22 characters. The server and phone work it out the same way. The test server alone trusts a claimed `uid` (`?uid=`, `testroom:uid`).
- **Only creating makes a room.** The phone that starts a game connects with `create`. Joining a code nobody created gets `nogame`, and the app shows "No game K7Q-M3X" on the home page (`roomMissing` in `app/sync.js`). `taken` is for a new game whose code is in use. The stand-in game code (`STANDIN_EPOCH`) is still there but no longer reachable through the server; remove it later.
- **Codes:** 6 characters from 31 (no 0/O, 1/I/L), shown `K7Q-M3X` (`CODE_CHARS`, `CODE_LEN`, `showCode` in `app/env.js`; `randomCode`, `cleanCode` in `app/lobby.js`). Typing adds the dash.
- **`app/serverroom.js`:** the phone side, with the same room interface the app always used. It:
  - reconnects with backoff (1, 2, 5, 10 s), and at once on `online` and when the screen comes back;
  - pings every 20 s;
  - takes a full `welcome` snapshot on every (re)connect;
  - resends its own states, and any shared write the server hadn't confirmed;
  - after 2 s without a connection, treats the others as gone.

  Test hooks behind `?testroom`: `?lat`, `__offline`, `__dropReplies`.
- **`server/worker.js`:**
  - routes `/room/CODE` to the `Room` Durable Object (SQLite-backed, hibernating WebSockets, `ping`/`pong` answered without waking it);
  - checks `ALLOWED_ORIGINS`;
  - runs a per-IP `Limiter`: 10 unknown codes a minute, then 10 minutes blocked, and 20 new games an hour;
  - sets an alarm every minute while phones are connected, closing ones silent for 75 s, and deletes the room 24 h after its last activity.
- **Local:** `scripts/demo-server.mjs` serves rooms at `ws://<host>/room/CODE` with the same room code (`scripts/ws-server.mjs` is a minimal WebSocket server, so there are no new packages). A page served from localhost uses it automatically (`SYNC_URL` in `app/env.js`). `?sync=` works only on local pages.
- **Removed:** `vendor/trystero.js`, the `trystero` package (lockfile edited by hand, no mirror URLs), `app/relay.js`, `turn.js`, the relay UI and `~relay` links (old links still open; the part after `~` is ignored), `testroom.js`, `tests/relay.spec.mjs`, and the Trystero and noble notices. `shareRelay` is now `greet` (it sends the "who left" list).
- **Tests:**
  - All 73 pass in Chromium and in Firefox.
  - A hostile phone is now a real connection to the room (`inject` in `tests/helpers.mjs`). The old bus injection silently did nothing.
  - The two tests for "a code nobody started still works" became tests of the new rule: "No game …", and a joiner getting the real game from the server while the host sleeps.
- **Version check (asked for by the bug-pass session, on William's request):**
  - The phone's `hello` carries `pv` (`PROTOCOL_VERSION` in `app/serverroom.js`). The server refuses anything below `MIN_PV` (`server/room-core.js`) with `outdated`, and a hello with no `pv` counts as too old.
  - The phone then shows "New version — tap to refresh" (`#update-banner`, `outdated()` in `app/sync.js`). It reloads by itself only when nothing is waiting to be sent (`pending`, `ops`, `deltaSum` all empty), checking every second; otherwise it waits for the tap.
  - **Deploy order for an incompatible change:** server first, still accepting the old `pv`; then the app; raise `MIN_PV` only once the app is live. Bump `pv` whenever a state or message changes shape in a way old code can't read.
  - **A server deploy drops every socket at once.** Phones reconnect and take a fresh `welcome`; `tests/server.spec.mjs` covers it through `POST /__demo/drop-all?room=CODE` on the local server, and covers the outdated reload with `?pv=0`.
  - **Stored data:** a room's `meta` has `schema` (`SCHEMA` in room-core). `upgrade()` runs on every hello, before the room is read, and is where a migration goes. Read stored values tolerantly (missing fields get defaults); never assume a stored room was written by the current code.
- **Bug pass, 2026-12-10 (after the first deploy, so the live Worker needs a redeploy):**
  - **Worker, "no such table: kv":** deleting an empty or expired room (`deleteAll`) drops the table too, and the same object can be used again before Cloudflare unloads it; every connection then failed with a 500. `ensure()` now runs on every connection and alarm. Found by running the Worker locally (`npx wrangler dev`), which works without a login and is worth doing after any `server/` change.
  - **Worker alarm:** a new connection no longer pushes the one-minute sweep back.
  - **Two tabs of one browser in the same game** (same secret, same id) kicked each other off once a second for ever. A connection closed with 4000 ("replaced") now doesn't reconnect until that tab is looked at again (`wake`). Tested in `tests/server.spec.mjs`.
  - **Waking with a dead connection:** on `visibilitychange`/`online` the phone pings, and reconnects if nothing answers in 4 s, instead of waiting up to 20 s for the heartbeat to notice.
  - Known and left: the per-IP block for guessing codes also blocks that IP's reconnects to real games for 10 minutes (shared mobile IPs). Free-plan limits to know: about 100,000 storage row writes a day; a tap is a few.
- **Kick (2026-12-10, uncommitted):** Remove in the player list on the invite sheet works on connected players too. The phone sends `kick {to}`; the server sends that player `kicked` and closes them with 4403, so they don't reconnect, and tells the others they left. Their phone goes to the home page with the code filled in ("You were removed…") and keeps its saved data, so joining again carries on with the same life total. Not a ban. Needs the Worker redeployed; until then the live server ignores `kick`, so a kicked phone just reappears.
- **Header (2026-12-10):** William finds it crowded. Ask before adding anything to it. Status is shown on the dot in the code chip: green spinner while sending, yellow while catching up, slow grey while waiting for players, red when there's no connection (the only status still written as text). The chip shows the code's first 3 letters and the player count.
- **Deploys are automatic** (added by the bug-pass session at William's request): `.githooks/pre-push` deploys the Worker before any push to `main` that changes `server/`, from the commit being pushed (`scripts/deploy-worker.sh`), and stops the push if the deploy fails. So the Worker is live before Pages republishes. `SKIP_WORKER_DEPLOY=1 git push` skips it once. An incompatible change still needs the two-step `MIN_PV` release above.
- **To deploy (by hand):**
  1. `cd server && npx wrangler login && npx wrangler deploy` (William's Cloudflare login).
  2. `SYNC_URL` in `app/env.js` is the deployed address, `wss://biorhythm-sync.dry-hall-a8a7.workers.dev` (deployed 2026-12-10 by the bug-pass session at William's request).
  3. Check `ALLOWED_ORIGINS` (`https://wmak.github.io`).
- **Next, once it's proven (was "Phase 2"):** the server keeps sleeping players' states and holds requests for them, and keeps goodbyes. That removes the `lastSeen` memory, `relayQueued`, the shared `queued` state, and the `gone` lists. Then:
  - "Catching up…" can end on the server's `welcome`, which it doesn't now, because a sleeping player's record isn't on the server yet;
  - game epochs and reverts move to server time;
  - the clock banner goes.

## Where things stand

- **Git:** `main` on github.com/wmak/biorhythm has the initial commit (`314ca6a BioRhythm`) and, on top, one commit with all the 2026-12-09 work described below (committed and pushed on William's request). GitHub's canonical name is `BioRhythm`, so the Pages URL is likely https://wmak.github.io/BioRhythm/.
- **Hosting:** GitHub Pages deploys from `main`, root folder. **Pushing to `main` republishes the live site, so always ask William before pushing.**
- **npm:** this Mac's global npm config uses an internal Sentry mirror (`sfw.security.sentry.io`). Never commit a lockfile that references it. Regenerate it in a clean temp folder:
  `cp package.json /tmp/x/ && cd /tmp/x && npm install --package-lock-only --registry=https://registry.npmjs.org/`, then copy `package-lock.json` back. Check with `grep -c sentry package-lock.json` (should print 0).
- **Licensing:** `LICENSE` (MIT, William Mak) and `THIRD_PARTY_NOTICES.md` (Trystero, noble-secp256k1, qrcode-generator, Scryfall art note). The licence headers in `vendor/` are restored.

## Poison and lag fixes

The first fixes of 2026-12-09:

1. **Poison could not go back to 0.** The poison tile hid itself when the last poison reached 0. Now, once anyone has had poison this game, it stays visible until a new game (`poisonEpoch` in `updatePoisonFlag`).
2. **Life totals flickered on opponent taps under real latency.** The owner's new total and the request's reply could arrive in either order, so the screen either forgot a change or counted it twice.
   - The owner now publishes `me.rids`, the request ids already included in its total.
   - The sender keeps confirmed changes in `settled` until the owner's record lists their rid.
   - `queuedFor(id)` skips in-transit changes the record already includes.
3. **Test support:** `testroom.js` takes `?lat=N` to simulate latency (per-message-type FIFO lanes). New tests are in `tests/lag.spec.mjs`, and `tests/helpers.mjs` now accepts a `lat` option.

## Fable network review: fixed

All findings #1–#13 from the network review are fixed in the working tree. The proof tests now live in `tests/network.spec.mjs`, along with new tests. `npm test` runs 25 tests.

- **#1 refresh wipes `game`:** a phone waits until it has heard the shared game state, or `GAME_GRACE_MS` (4 s) has passed, before writing it (`openRoom`, `markGameReady`). A brand-new game is ready at once.
  - All writes go through `setGame(patch)`, which merges onto `gameBase()`: the live state, or the last one saved locally (`biorhythm:game:CODE`).
  - Reverts now also travel in player records (`me.revert`).
  - A phone that sees an older game written re-asserts its own.
- **#2 tap before revert:** every request carries `rv`, the last revert its sender applied (`stamp()`). The owner applies a newer `rv` first, then refuses a request made before its own latest revert.
- **#3:** `flushOps` returns if `ops.get(id) !== list` after the await.
- **#4:** `nextStamp(cur)` = max(now, cur+1) for epochs, `ledgerAt` and `revert.at`. `saneStamp` refuses stamps more than a day in the future.
- **#5/#6:** `onAdjustRequest` requires a 16-hex `rid`, a positive integer epoch, and a known `src`. Every shared write goes through `put()`, which logs failures.
- **#7:** a sleeping player shows "?" and "asleep · restoring" after a restore.
- **#8:** the table adopts a new epoch before applying its revert, and a revert needs an epoch.
- **#9:** a request that arrives before `selfUserId` is known gets 'later'.
- **#10:** `ridLog` keeps up to 25 rids per sender (`RIDS_PER_SENDER`), saved across refreshes. Raised from 10: an id that dropped out before the sender saw it was counted twice for up to 15 s.
- **Instant display for every change (follow-up to #10):** `CHANGES` holds one pure rule per kind of change (life, cmd, poison, tax). The owner (`applyOp`), the table's own seats (`editSeatOp`) and the sender's display all use these rules.
  - `unconfirmed(id)` lists every change I've sent that the owner's record doesn't include yet: settled, outbox, ops queue and pending.
  - `project(id, p)` applies those changes to the record, and `allPlayers()` returns projected records, so every view shows changes at once (with `pend` and `queuedLife` for the "sending…" and "queued" hints).
  - **To add a new kind of change:** add a rule to `CHANGES` and a check to `validChange`, then send it with `sendOp`. It gets instant display, queuing while asleep, retries and reset/revert handling for free.
- **#11:** a `rejoining` flag; Leave during a rejoin wins.
- **#12:**
  - `safeArt` allows only data:image or cards.scryfall.io URLs in CSS.
  - `cleanRec`, `listOf`, `histOf` and `allHists` sanitize other phones' records, Logs and seats.
  - Not done: a room password.
- **#13:**
  - Shared `openRoom`/`closeRoom`, `peerOf()`, and one retry interval (idle when no room).
  - The `inFlight` shim and the `typeof ops` guard are removed.
  - `testroom.js` is now strict: `getSelf` answers after 300 ms, peerId ≠ userId, and `maxBytes` (default 16 KB) rejects `set`.

Compatibility note: a phone on the old version sends no `rv`. If a revert has happened this game, its taps are refused, so everyone should update.

## Adversarial review: fixed

A second, read-only review looked for hostile and careless input. All of its findings are fixed, with tests in `tests/adversarial.spec.mjs`; `npm test` now runs 39 tests.

- **H1:** a wild `game` epoch counts as none (`gameEpoch`), and Trystero `validate` functions on every shared state drop malformed values before the app sees them. `testroom.js` honours `validate` too.
- **H2:** a phone can only deal commander damage from itself. The table can deal it for any player, or for one of its own published seats. `me.cmd` keeps at most 16 sources.
- **H3:** `store.set` never throws (it returns whether it saved), and `publish` sends before saving.
- **M1:** rolls and picks need `saneStamp(at)`, and are remembered per room (`seenKey`).
- **M2:** each phone's Log keeps only entries with believable times, at most 90 (`histOf`).
- **M3:** a table's Log rows must name one of its published seats (`e.seat`), or be its own events.
- **M4:** `cleanRec` keeps only the fields the app uses. At most 8 others are shown (`OTHERS_MAX`) and 12 remembered (`KNOWN_MAX`).
- **M5:** each sender gets a budget of 40 changes per 10 s (`spendBudget`); past it, the answer is 'later'.
- **L1–L7:**
  - Pick ids are always a list.
  - `cleanText` strips control, zero-width and direction characters from names and Log text.
  - Numbers are clamped (life −999..9999, poison and tax 0..99).
  - Initials use the whole first character, so emoji work.
  - The call-back check uses cleaned records.
  - Table seats are taken only from table phones (`tableSeatsOf`).
  - Other phones' art must be JPEG or PNG, at most 1024 px (header check in `safeArt`). My own art is trusted.
  - Opening another game's link mid-game asks first, and keeps this game's saved state (`switchGame`).
- **Also:** a change counts as confirmed once the owner's record lists its id, even if the reply was lost or late, so a slow connection no longer stalls the queue.

Still open: anyone with the 4-letter code can join (a room password would fix this). Trystero record timestamps come from the sender, so a hostile peer can still win last-write-wins on `game` with a valid but newer value.

## Other changes

- The main mode is now called **Commander** (was Normal), and the default starting life is **40** (`DEFAULT_LIFE`). A phone that already saved a starting life keeps it.
- `.claude/launch.json` has a `demo` entry (the demo server on 8090) for the browser pane.

## Mobile style pass

All in the "Mobile polish" block at the end of `style.css`; no markup or script changes.

- Sheets use `width: 100%` (not `100vw`) and their rows no longer shrink, so a tall sheet scrolls instead of drawing rows over each other. Sheets are tighter on short screens (portrait under 700 px high, landscape under 480 px).
- Dice grid columns can shrink (d8 was cut off at 320 px wide); on a landscape table phone the dice sit in one row, so the sheet fits with no scrolling.
- The hidden colour input no longer widens the "Your look" sheet.
- `#game .me` has a minimum height; the open counters card scrolls instead of crushing my life total on short phones.
- Small controls (call back, table bar buttons, the two fold toggles, the seat ⚔ ☠ button) get a larger invisible touch area via `::after`.
- Scroll bars are hidden only on desktop pointers (`hover: hover` and `pointer: fine`), which is what the demo runs in.

## Demo uses the real rules

- `rules.js` (new) holds the counter rules: `CHANGES`, `validChange`, `applyChange`, `countersOf`, `clamp`. `app.js` and `demo.js` both import it. It's also in `scripts/check-syntax.mjs`.
- Demo bots no longer keep their own arithmetic. `botState` folds scripted events (`scriptOp`) and changes asked by other windows (`asked`, bus message `asked`) through `applyChange`, in time order, and logs them like a real phone.
- The demo `request` refuses invalid changes, like `onAdjustRequest` does. The player window's scripted events go through `applyOp`.
- `tests/demo.spec.mjs` covers this with a fixed clock, so the scripted game stands still.
- Still demo-only: bots ignore resets, reverts and epochs, and a window opened late doesn't get earlier asked changes.

## Bug pass: fixed

Tests in `tests/rooms-and-table.spec.mjs`.

- **A code nobody started:** after `GAME_GRACE_MS` with no game heard, phones and the table play in a stand-in game, `STANDIN_EPOCH` = 1. Any real game is newer and replaces it. Only a roll, revert or mode switch writes it to the shared state; `reassertGame` never does. A lone phone sees "Nobody has started game CODE yet".
  - Joining a code nobody started is allowed on purpose (William, 2026-12-09). There's no server to say which games exist, and "no such game" looks the same as "everyone in it is asleep". A "Looking for game…" screen that blocks after ~10 s was offered and declined.
- **Game link without a name:** the lobby shows only the Join card, titled "Join game CODE" (`lobbyByLink`). Enter after the name joins. "Start a new game instead" brings the New game card back.
- **Table Log:** a reset or restore moves the table's rows to the previous game (`p`) under a reset line (`tableAdopt`); a revert greys later seat rows and adds a "reverted to" line.
- **Rolls under clock skew:** a roll is stamped `nextStamp(max(rollSeen, firstSeen))`, so it's always newer than the last one seen.
- **Phones next to a table:** the table counts as company in the status bar, the empty message names its seats, and the commander damage box has a tile per table seat (`allTableSeats`).
- **Table invite sheet:** opens only for a brand-new table game, not on reload or rejoin.
- **`isLocal`:** seat ids are `L` + digits. Trystero user ids are 22 letters and digits, so 1 in 62 also starts with "L"; that player used to vanish from the table.
- **Test room:** shared-state writes are stamped after the value they replace, like Trystero's hybrid clock. `tapHalf`/`hold` retry a box read during a redraw (fixed the occasional `game.spec.mjs:24` failure).
- **Sleeping phones keep their Log, art and seats:** Trystero deletes everything a phone published once it drops off. The app keeps the last value of `hist`, `art`, `role` and `tseats` per phone (`lastSeen`, saved as `biorhythm:peers:CODE`, at most 16 phones each; forgotten on bye or Remove). Read other phones' published state through `peerVal(name, id)` / `peerIds(name)` / `isTable(id)`, never `state.get(id)` directly. A sleeping player's Log from before a reset shows as the previous game.
- **Art is sent as a Scryfall address only** (`artUrl`, `cards.scryfall.io`), not a picture. Art saved before addresses were kept is looked up once by name (`fillArtUrls`, through the throttled Scryfall queue; never in the demo or tests). The picture copies (`full`, `thumb`) stay on the phone for its own screen. Receivers still accept the small pictures older versions send (hence `maxBytes: 42000`).
- **Clock warning:** at the start of a game (and when coming back to the app with the warning showing), the phone compares its clock with the web server's (`Date` header of a `HEAD manifest.webmanifest?clock=…`). More than 5 s off shows a banner (`#clock-warn`) saying fast or slow and to turn on automatic time: Trystero drops updates stamped more than 10 s in the future, so a fast phone isn't heard and a slow one doesn't hear others.
- **Damage box race:** a table's seat list counts only once its role is known; the box now redraws when the role arrives too (they can come in either order).
- **Test room realism:** a phone that drops off takes its per-user state with it (`_evict`, `has`), and per-user state carries a stamp so an older value never replaces a newer one (posts can arrive out of order). Tests in `tests/asleep-and-clock.spec.mjs`.
- **Smaller items** (tests in `tests/housekeeping.spec.mjs`):
  - **Old games are forgotten:** `biorhythm:rooms` records when each game was last used (`touchRoom`, called from `publish` and `saveTable`, at most once a minute). When the app starts, `forgetOldRooms` (`app/env.js`) deletes every `biorhythm:<kind>:<CODE>` key of a game unused for 7 days, except the game in the link and this phone's table game. Saves from before this started their 7 days on first load.
  - **"No connection":** `networkDown()` (`app/sync.js`) is true when the browser is offline, or (real network only, after 8 s to connect) no Nostr relay socket is open (`getRelaySockets`). It's checked every 3 s and on online/offline events, and the screen redraws only when the answer changes. Players and the table then show "No connection" in red instead of "Waiting…" / "Scan to join".
  - The reset dialog no longer says "can't be undone"; it points to the Log.
  - Table Exit calls `screen.orientation.unlock()`.
  - The test server runs with `--no-reload` (`playwright.config.mjs`), so editing files during `npm test` no longer reloads the pages under test. The demo still live-reloads.

## Sentry

- `sentry.js` (new, a plain script loaded in `index.html` before `app.js`) loads the Sentry browser SDK 11.25.0 from Sentry's CDN (tracing + logs bundle, with an integrity hash) and sets up errors, logs and tracing.
- It's off on local servers, in the demo (`?demo`) and in tests (`?testroom`): the SDK isn't even loaded. Add `?sentry` to a local URL to try it (environment `development`).
- Privacy: `sendDefaultPii` is false, no names are sent, and the room code (`#CODE`) is stripped from events, spans, logs and breadcrumbs. `tracePropagationTargets` is empty, so no tracing headers go to Scryfall or the relays.
- The app talks to it through `window.obs` (`log`, `error`, `span`), which are no-ops when Sentry is off or blocked. Instrumented so far: failed state writes (`put`), each phone-to-phone change as an `adjust.request` span with its outcome (`askPeer`), "room opened" and "game state ready" logs with timing, and revert/restore logs. `console.warn` and `console.error` are captured as logs.
- Not set: a `release`. Source maps aren't needed (nothing is minified).
- **Blocked by an ad blocker:** `window.obs.blocked` becomes true (and `obs-blocked` fires on window) when the SDK script fails or loads empty, or when a no-cors `HEAD` to the DSN's envelope address fails after init. Never while offline. The home page then shows a small note (`#obs-note`, `app/lobby.js`). Tested with the script blocked (`tests/housekeeping.spec.mjs`); the reports-blocked case was checked once against the real SDK with all of `*.sentry.io` blocked.
- The full test suite was not run after this change (William asked to skip it).

## Home page and header

- The home page is one card (`#start-card`) with two tabs: Join (`#join-toggle`, shown first) and Create (`#new-toggle`). The panels are `#join-card` and `#new-card`; `openCard('join' | 'new')` switches them. Tests open Create with the `openCreate` helper.
- The tagline and the "Or scan the QR code" hint are removed.
- A game link still shows only Join (the Create tab is hidden) with "Start a new game instead".
- Player header: the room code keeps its natural width and the four buttons share the rest evenly.

## Code layout: app.js is split into modules

`app.js` is now a short entry (under 40 lines) that loads the parts in `app/`. Line numbers for `app.js` elsewhere in this file are from before the split: search by function name instead.

| File | What it holds |
|---|---|
| `app/env.js` | Demo and test switches, constants, storage (`store`), `$`, `obs`, and the cleaners for other phones' text, colours and pictures. Imports nothing from the app. |
| `app/input.js` | Touch helpers: `bindHold`, `bindSeg`, `tileTap`. |
| `app/prefs.js` | What the phone remembers between games (`myName`, `myColor`, `myArt`, ...) and their setters. |
| `app/peers.js` | Other phones' published state (`peerVal`, `lastSeen`), `known`, `cleanRec`, `allPlayers`. |
| `app/sync.js` | The game: `openRoom`, `startGame`, `publish`, `redraw`, epochs, resets, `applyRevert`, `applyOp`, `onPlayerChange`, clock check, wake lock, `rejoin`. |
| `app/queues.js` | Changes to other players: `pending`/`outbox`/`ops`, `project`, `flushPending`, `onAdjustRequest`. |
| `app/lobby.js` | The home page and its tabs. |
| `app/player.js` | The player's screen: `renderMe`, `renderOthers`, 1v1, counters, commander damage, breaks. |
| `app/table.js` | The table display. |
| `app/dice.js`, `app/log.js`, `app/menu.js`, `app/art.js` | Dice and picks; the Log and revert/restore; share sheet, menu and reset; the Look sheet and Scryfall. |

Rules that keep this working:
- **A module's `let` can only be assigned inside that module.** Other modules read it through the import (it stays live) and change it through a small function next to it, e.g. `setRoomCode`, `setKnown`, `setMyName`, `logTable`, `logMine`, `releaseWake`.
- **The modules import each other in circles**, which is fine for functions but not for code that runs while the page loads. `env`, `input` and `prefs` import nothing from the rest, so they are always ready first. A helper another module calls at load time must be a `function` declaration (hoisted), not a `const` arrow.
- **Redraw through `redraw()`** (in `sync.js`) after changing game state. It picks the table or the player screen. `renderTable`, `renderOthers` and `renderMe` are still called directly inside their own screen's module, and `publish()` still calls `renderMe()` only.
- `scripts/check-syntax.mjs` checks every file in `app/`. To check imports and exports: `npx esbuild app.js --bundle --format=esm --outfile=/dev/null`.

## Connections that fail in the real world, and the TURN relay slot (uncommitted)

- **The problem (2026-12-09):** on the live site, phones on mobile data and on office Wi-Fi couldn't open direct connections to each other, so each kept its own totals. Sentry shows it as `room error {"code":"peer-connect-failed", ...}`. The deployed code itself syncs correctly when devices can reach each other. The network library and its settings didn't change in `418c7dc`.
- **`turn.js`** (new, at the root) exports `TURN_SERVERS`, empty by default. William pastes his provider's servers there. `relayOptions()` in `app/sync.js` passes them to Trystero as `turnConfig`. Direct connections are still preferred.
- **`?relay`** on the address forbids direct connections (`iceTransportPolicy: 'relay'`), to check that the relay works. It's ignored when no servers are set.
- Verified over the real network: with no servers nothing changes; with servers they reach `RTCPeerConnection`; with `?relay` only relay candidates are allowed. Not verified: a real relay, since there are no credentials yet.
- `sentry.js` now also strips `room-CODE` (the network library's error messages carried the room code to Sentry).
- **Relay details can be typed on the invite screen** ("Players can't connect? Add a relay": server, username, password). `app/relay.js` keeps them on the phone (`biorhythm:relay`), expands a server name into the usual four addresses, and `roomUrl()` adds them to the link and QR as `#CODE~<base64>`. A joiner's phone stores them for that game (`biorhythm:relay:CODE`) and strips them from the address bar (`openFromHash` in `app.js`). Saving reconnects the phone (`rejoin`). `sentry.js` strips the `~…` part too. This way credentials never need to be in the repo; `turn.js` stays empty unless a site-wide relay is wanted.
- **Players pass relay details on.** A device that joined by typing the code has none. `shareRelay()` (in `sync.js`, called from both `onUserJoin` handlers, and once more 2 s later) broadcasts them on the `relay` action; a device with none for that game stores them (`takeRelayFromPeer`) and calls `rejoin()`. So a device that reaches even one player ends up on the relay. Tests: `tests/relay.spec.mjs`.
- Ideas not built: a "Can't connect to N players" warning, and a no-account fallback that carries game data over the public Nostr relays.
- Testing real connections from one machine: launch Chromium with `--disable-features=WebRtcHideLocalIpsWithMdns`, otherwise two headless browsers on the same Mac can't connect.

## How to run things

- **Tests:** `npm test` runs `scripts/check-syntax.mjs` and then the Playwright suite: Playwright's Chrome headless shell (no `channel`; install once with `npx playwright install chromium-headless-shell`, 101 MB, already installed on this Mac), three quarters of the cores as workers, about 7 s for 59 tests (about 9 s for the whole command).
- **Flow tests (only on request, never in `npm test` or the hooks):** `npm run test:flow` (`playwright.flows.config.mjs`, `flows/`, port 8097, about 30 s). Whole walks through the app at real speed (`?testroom&speed=1`) at 390×844, 360×640 and an iPhone 13 user agent: home → Name & commander → Partners → search and pick both → step through art → a game; and a two-phone game (the second phone always an Android Pixel 7, which checks Set life has no ±) through opponents, commander damage, every Menu item (Set life with the iPhone ±), Log, every die, Reset. At each step `checkLayout()` (`flows/layout.mjs`) looks for controls that a tap would miss (covered by something else, at five points each), the box being typed in or its suggestions under a stand-in keyboard (the visual viewport 300 px shorter while a text box has focus), and sideways scrolling. Scryfall is faked (`flows/scryfall.mjs`). To watch: `FLOW_VIDEO=<dir> FLOW_SLOW=700 npm run test:flow -- --project='iPhone 13' --workers=1` records each phone to `<dir>` (a pause of 700 ms before each action). It found the sheet ✕ over Partners while searching and the coin's "Heads" wider than the screen; both fixed.
- **Dice spin (2026-12-13):** the numbers a die shows before its result are the same on every phone: `spinValues()` in `app/dice.js`, seeded by the game's `run` id and the roll's Log number (never the same number twice running). The result was already the server's. Each phone starts the spin when it hears the roll, so one that hears later is a moment behind. Test: "a die spins through the same numbers" in `tests/rooms-and-table.spec.mjs`.
- **Roll rate and several dice (2026-12-13, server change: deploy the server first):** a room takes rolls and picks at up to one a second (`CAPS.rolls`: a burst of 6, then one a second). The first ones are still stored before anyone hears of them (`CAPS.dice`: 6, then one every 10 s); past those they go with the next 5-second batch (`batched` in `RoomCore.message`), so heavy rolling costs no rows of its own. Chosen trade-off: a room restarting within a batch of one of those may roll it again, differently. The sheet has a count (− n +, up to `ROLL_DICE_MAX` = 20 in `server/rules.js`): `{type: 'roll', sides, count}` is one roll and one Log line, `{kind: 'die', sides, count, results, result}` with `result` the total (for coins, how many Heads). The dice buttons read 3d6, 3 coins…; the result box shows the total with each die under it. An older server ignores `count` and rolls one. Tests: "past the rolls stored first…" in `tests/server.spec.mjs`, "several dice in one roll" in `tests/game-model.spec.mjs`.
- **Dice sheet from the Menu (2026-12-13):** opened from the Menu (not the header's die or the table's), the sheet stays open while rolling: the `#roll-show` box moves into the sheet above the dice (class `inline`) and keeps the newest result, and each roll while it's open spins shorter (650 ms × 0.7 per roll, at least 150 ms; `spinMs()` in `app/dice.js`). Other phones see the usual overlay. Picks still close the sheet (their result is shown on the cards). The room's roll limit still applies (below); its wait shows in the sheet. Test: "dice from the Menu" in `tests/rooms-and-table.spec.mjs`.
- **Faster joining (2026-12-13):** the home page's code box joins by itself on the 6th character, and takes a pasted game link (the code after `#`). "Join as table display" with no code yet lights up (`wantTable` in `app/lobby.js`) and focuses the box, so the code then joins as the table. Phone-to-phone NFC isn't possible from a web page (an NFC sticker with the link would work); not built. Test: "the code box joins by itself" in `tests/rooms-and-table.spec.mjs`.
- **Table display code and QR (2026-12-13):** the table's header shows the whole code (K7Q-M3X); the phone's chip still shows 3 letters. A QR of the join link with the code under it (`#t-qr`) sits in the middle of the seats until the game starts: the first life, commander damage, poison or tax change since the last reset (rolls don't count; a reset brings it back). Not while arranging seats or before the server has made the game. Taps go through it to the seats under it. Path there: mocks A (middle), B (on each seat), C (full screen); William tried B on one seat, then the last seat, then chose the middle. With 5 or 6 seats it covers the middle seats' totals until the game starts. Test: "the table shows the whole code, and a join QR in the middle" in `tests/rooms-and-table.spec.mjs`.
- **Odd seat counts (2026-12-13):** with 3, 5 or 7 seats, Seats mode shows **End | Rows** in the seat bar (only then, and only while arranging; William asked for a way to choose). End (the default): one seat across both rows at the right-hand end of the table, facing in (270°), the rest two rows facing each other; its column is 0.7 of the others for 3 seats, the same width for 5 and 7. Rows: the shorter row's seats stretch to fill it (a grid of top × bottom columns). Saved with the layout (`odd` in `biorhythm:layout:<code>`); switching clears the seats' ⟳ turns, since the default facings change. `seatGrid()` and `defaultRot()` in `app/table.js`. Test: "an odd number of seats" in `tests/seats.spec.mjs`.
- **Commander suggestions (chosen 2026-12-13 over a full-screen search):** while a search box has focus the sheet scrolls so the boxes sit just under the ✕, with everything above them hidden (`visibility`, so nothing moves), and the suggestions are one panel floating over the sheet from under the boxes to the keyboard (plain rows, the typed letters in the accent colour). Nothing below the boxes is pushed down. 360×640 shows about 4 rows and the list scrolls; 390×844 shows all 8.
  - **Test speed:** under `?testroom` the app's waiting timers run `SPEED` (10) times faster: `ms()` in `app/env.js` wraps the game grace period, retries and request timeouts, network re-checks, the Log save timer and the dice/pick animations. Not scaled: hold-for-±5 (real touches), the Scryfall throttle, the change budget, and Log grouping (it's compared with real taps, so it's 500 ms in tests). `testroom.js` scales its lag and heartbeat to match (heartbeat no faster than every 100 ms), and `tests/helpers.mjs` has `wait(page, realMs)` (scaled, at least 150 ms) and `newLogLine(page)`. A test checks the two speeds match. `?speed=1` on a test page runs it at real speed.
  - **What made it slow before:** phones from earlier tests were never closed (they held Chrome's six connections per server, so later tests stalled), the test bus sent every message to every page in every room, and `host()` waited on five real clicks. Fixed: `track()` closes earlier tests' contexts, the bus routes by room, `host()` presses its setup buttons in the page.
  - **Then:** the headless shell (instead of the installed Chrome, about 12.5 s) brought it to about 9 s; scaling the lag tests' 5 s watch window and narrowing test Log grouping to 500 ms brought it to about 7 s. 20× timers made it slower and flaky; Chrome flags barely helped.
  - The tests use `?testroom`, which loads `testroom.js` and talks over the demo server's message bus (`scripts/demo-server.mjs` on port 8099). No public relays are involved.
  - Note: `node --check app.js` on its own **doesn't** catch errors, because the file is treated as CommonJS. Use `npm run check`.
- **Pre-commit:** `.claude/settings.json` has a PreToolUse hook on Bash that runs `scripts/precommit.sh` (npm test) before any `git commit` and blocks on failure. `.githooks/pre-commit` does the same for manual commits; enable it with `git config core.hooksPath .githooks`.
- **Demo:**
  - `npm run demo` (`scripts/demo.sh`) starts `scripts/demo-server.mjs` on 127.0.0.1:8090, with live reload and a bus linking the windows. It opens two Chrome app windows: the table at 844×390 and the player at 390×844.
  - Side by side in one page: http://127.0.0.1:8090/split.html. Each iframe has its own storage via `?ns=`.
  - URL options: `?demo` (player view), `?demo=table` (table view), `&busy` (shows every card state).
  - The demo bots are in `demo.js`, with hard-coded Scryfall art URLs so no API calls are made.
- **Screenshots:** if needed, `node scripts/shot.mjs <url> <out.png> [w] [h]`. Only save them when William asks.

## William's preferences

- OLED pure-black UI with pastel player colours and thin coloured outlines. Squarer buttons (`--btn-radius` 8px). One-tap controls: tap the left/right halves, hold for ±5.
- Don't save screenshot files unless he asks. Check things visually in the browser pane or the demo instead.
- Never navigate the browser tab he's watching (split.html). Test in a separate tab.
- Respect Scryfall's API limits: autocomplete 10/s, `/cards/named` and `/cards/search` 2/s, and a 30 s back-off on 429. Images on cards.scryfall.io have no limit. Credit artists.
- **Commits and pushes only on his explicit say-so in the current request.** A push to `main` updates the live site.
- He reviews changes in the demo and likes short, plain-language reports.

## Leaving the game (who left is passed on)
- The `bye` goodbye only reaches phones connected at that moment, so a sleeping phone, the table, or one that couldn't reach the leaver kept showing them as asleep.
- Each phone now keeps a per-room list of who left (`biorhythm:gone:CODE`, `gone`/`markGone`/`takeGone`/`noteLive` in `app/peers.js`) and sends it on the `gone` action to everyone who joins or wakes (in `shareRelay`). The leaver waits 400 ms after `bye` before closing so the goodbye goes out.
- A player who comes back with the same browser (same id) shows up live and is taken off the list. A list entry is ignored for a player this phone has seen live since they left.
- Tests: `tests/leaving.spec.mjs`.

## Queued changes are shared
- A change to a sleeping player used to show only on the phone that made it; the table and other phones saw it only once the player woke.
- Every phone (and the table) now publishes what it has queued on the `queued` user state (`publishQueued` in `app/queues.js`, called from `saveOutbox`). `project()` adds others' queued changes (`queuedByOthers`), skipping any whose request id the player's record already lists, any from another game (epoch), and never on the player's own phone. `queued` is in `PEER_STATES`, so a sleeping sender's queue is remembered too.
- Tests: `tests/queued-shared.spec.mjs`.

## Delivering for absent senders; table goodbye; Remove for everyone
- `outbox` is gone: life taps add up in `pending`, then get an id and join `ops` (one FIFO per player, all kinds). While the player is online, taps batch while a change is in flight; while they're asleep, taps get their id after a 1 s pause (`sealPending`). Old saved `outbox` entries are moved into `ops` on load.
- `relayQueued` (every few seconds): whoever is awake with a player delivers changes an absent sender published in its `queued` state, with the original id (so the change applies once) and `for: sender` (the Log names the sender). The table does it if present, else any phone. Commander damage is relayed only by the table (phones can only deal damage from their own commander).
- Leaving (`sayBye`): ids for waiting taps, publish the queue, then `bye`. Others keep a leaver's remembered `queued` (`forgetPeer(id, ['queued'])`) so it's still delivered; it's dropped once everything in it has landed.
- The table says goodbye on exit too, so phones drop its seats. Values from a gone id are ignored at once (`peerVal`, `peerIds`, `allPlayers`), even while their connection lingers. A table that comes back clears its entry (role counts as seen live).
- Menu "Remove X" now uses `removePlayer`, which marks them gone and sends it to everyone. If they really come back, they show up again.
- Tests: `tests/absent-senders.spec.mjs`.

## Catching up
- After opening a game (`openRoom`) or waking (hidden 5 s+), `startCatchingUp()` (sync.js) holds changes to other players: `sendAdjust`/`sendOp` return false and call `heldTap()` (vibrate, status flashes yellow). It ends on the first player/role state from another device, or after `CATCHUP_MS` (2.5 s) if nobody is there. My own life and the table's own seats are never held.
- While it lasts: `body.catching-up` dims opponent cards, phone seats on the table, the 1v1 opponent and the damage-dealt tiles; the status says "Catching up…".
- A phone can't know it has heard everything (another may be asleep with news); this covers the moment it plainly hasn't.
- Tests: `tests/catching-up.spec.mjs` (runs one page at `?speed=1` so the pause is long enough to tap in).
