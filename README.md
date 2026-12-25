# BioRhythm

A phone-first life counter for Magic: The Gathering, built for Commander. Every
player opens the page on their own phone, joins the same game (a 6-character code
like `K7Q-M3X`, or a QR code), and keeps their own life total. Everyone sees everyone's totals
live. A spare phone in the middle of the table can show every seat at once.

The app is a static site. Each phone keeps one secure WebSocket connection to a
small sync server (a Cloudflare Worker with one Durable Object per game, in
`server/`), which passes changes between the phones in a game and keeps the
game's shared state. It works on mobile data and office Wi-Fi, where phones
often can't connect to each other directly.

## How it plays

### Starting and joining

- **Join**: type the code, or scan the QR code on another player's phone. A
  game link (`…#CODE`) opens that game directly. If you haven't entered a name
  yet, you see only that game to join, and Enter after your name joins it.
- **Create**: pick 20, 30 or 40 life (40 by default) and the mode, Commander or
  1v1, then **Start a game**. Tap the code at the top to show the QR code and
  invite link.
- If nobody has started the game you joined (a mistyped code, or everyone
  tapped Join), you're told so. You can still play there, and if the real game
  turns up, it takes over.
- Refreshing keeps your game, and the screen stays awake while you play (on an
  iPhone or iPad, from your first tap after the page opens). Add the page to your
  home screen to use it like an app.
- If the app opens on its home page in the middle of a game, tap **Back to game
  K7Q-M3X** there to go straight back in, with your totals. It's offered for a
  day after you last used the game, unless you left it.

### Your life total

- Tap the left half for −1 and the right half for +1. Hold for ±5, repeating.
- Each phone owns its total. When someone taps your card on their phone, your
  phone makes the change, so totals never conflict.

### Other players

- Tap the left or right half of an opponent's card to change their life, and
  hold for ±5.
- A phone that's asleep stays on screen, dimmed, with its last total, Log and
  art. Changes you make for it are queued and arrive when it wakes. Players who
  aren't coming back can be removed from the ⋯ menu.

### Commander

- **Commander damage**: one card above the opponents, folded until you open
  it, with a **Taken | Dealt** switch (Taken first; picking either opens the
  card). Taken has a tile for each opponent, and for each partner separately:
  damage their commander dealt you, which also comes off your life. If an
  opponent takes your commander and hits you with it, that damage counts too:
  tap **+ from my own commander** under the tiles to add a **Mine** tile (it
  stays while it's above 0; on a table display, a seat's ⚔ ☠ panel has
  **+ from their own commander** for an **Own** row, and the number shows in
  the seat's own place on its map). Dealt records damage your commander deals them,
  sent to their phone like any other change. Tap the halves for ±1, hold for
  ±5; 21 from one commander is lethal. Folded, the title turns red when you're
  within 6 of that.
- **Poison**: tap ☠ to start counting. Once anyone has had poison this game, the
  counter stays visible. 10 is lethal.
- **Commander tax**: +2 for each cast, tracked per partner.
- **Partners**: choose One or Partners on the home page or in the ⋯ menu.

### 1v1

Pick 1v1 when creating the game, or switch modes in the ⋯ menu (this changes it
for everyone). Both totals sit at the top, each with − and +, and every change
to either total is listed underneath. 1v1 has no commander damage or tax, but
poison still counts.

### Table display

A phone in the middle of the table that shows every seat, each turned to face
its player. It isn't a player itself.

- **Host on a table phone** (Create tab) starts a new game on it. **Join as
  table display** (Join tab) adds it to a game that's already running. A device
  that has been the table starts on **Table display** next time.
- Seats without a phone work like a one-device life counter, and phones see
  them too. **Exit** on the table takes them out of the game. If that device
  joins as a player instead and leaves, they stay, and anyone can remove them
  (tap the code at the top).
- **Seats**: tap two seats to swap them, ⟳ to turn one, ✎ to rename one, and
  − / + to change how many there are (1 to 8).
- The ⚔ ☠ button on a seat opens that player's commander damage, poison and
  tax, turned to face them.

### Dice, picks and breaks

- **Dice**: coin, d4, d6, d8, d10, d12 or d20, plus a random opponent or a
  random player. Before anyone's life has changed, a random player means "who
  goes first". Every phone and the table show the same result at the same time.
- **Breaks**: ⋯ → Take a break. It shows on your phone at once, and so does
  **I'm back**, even with no connection; the others see it once you're connected
  again. Others can call you back once, and your phone beeps, buzzes (iPhones
  don't let web pages do that) and, where allowed, shows a notification. Taking
  a break asks to allow notifications and signs the phone up for a push, so the
  call-back reaches it locked too, with the app paused ("You're being called
  back to the table"). On an iPhone that needs the app added to the home screen.

### Log, revert and reset

- **Log** shows every life change for everyone: who made it, and commander
  damage by source. Quick taps are grouped.
- **Revert**: tap any line in the Log to put the whole game back to just after
  it. That covers everyone's life, commander damage, poison and tax. Later
  changes stay in the Log, greyed out.
- **Reset** (in the Menu; ↺ on the table display) sends everyone back to the starting life. To undo it, tap a line
  from before the reset in the Log to restore that game.

### Name & commander

Pick a colour (16 pastels, or any colour), one commander or partners, and
commander art. Search Scryfall
for your commander, and tap the art to step through its other printings. The
artist is credited. Other phones get only the image's address on Scryfall and
load the picture from there.

### Status at the top

- **Green dot**: connected to other players. The number is how many are in
  the game.
- **"Waiting…"**: the network is fine and nobody else is here yet.
- **"No connection"** (red): the phone is offline or can't reach the sync server.
  Your changes are kept and sent when you're back.
- **Clock warning**: if this phone's clock is more than 5 seconds off, a banner
  says so. Phones drop updates stamped too far in the future, so turn on
  automatic date and time.

## Privacy

- There's no account. Names, totals, Logs and commander art addresses pass
  through the sync server (Cloudflare) and are stored there while a game is in
  use; a game is deleted 24 hours after its last activity. Opening it later on
  a phone that was in it starts it again with that phone's totals and any
  changes still waiting on it, and the others rejoin with the same code. Anyone
  with a game's code can join it, and any player can remove another (they can
  join again). The server only lets
  phones join games someone created. If a network enters too many wrong codes
  or starts too many games, new joins from it wait a minute; players already
  in a game are never affected.
- Each phone saves its own games in the browser (localStorage). A game not
  opened for 7 days is deleted the next time the app starts.
- Commander search sends only the typed text to Scryfall. Requests are
  throttled to Scryfall's limits.
- The live site reports errors, logs and performance traces to
  [Sentry](https://sentry.io). Player names, room codes and commander searches
  are taken out on the phone before anything is sent, and Sentry is told not to
  record IP addresses. Users are counted by a random id each browser makes up
  for itself and keeps in its own storage.
  Local copies, the demo (`?demo`) and the automated tests (`?testroom`) send
  nothing. See `sentry.js`.
  If an ad blocker stops these reports, the home page shows a small note; the
  app works the same either way.

## Develop

There's no build step for the app itself: `index.html` loads `app.js`, which
loads the modules in `app/`. If they can't start (a script from another version
than the page, or one that didn't load), `index.html` reloads itself once, then
shows a message with a Reload button.

| File | What it holds |
|---|---|
| `app/env.js` | Constants, storage, and the checks applied to anything another phone sends |
| `app/sync.js` | Joining a game, publishing my state, resets, reverts, the clock check |
| `app/serverroom.js` | The connection to the sync server: one WebSocket, reconnecting, and the test hooks |
| `server/room-core.js` | The sync server's game room, shared by the Worker and the local test server |
| `server/worker.js` | The Cloudflare Worker: rooms, per-network limits, deleting idle games |
| `app/queues.js` | Changes sent to other phones: queuing, retries, applying each once |
| `app/peers.js` | Other phones' published state, including what's kept while they sleep |
| `app/player.js`, `app/table.js` | The player's screen and the table display |
| `app/lobby.js`, `app/menu.js`, `app/log.js`, `app/dice.js`, `app/art.js` | Home page, menu and share sheet, Log, dice, look and Scryfall |
| `rules.js` | The counter rules (life, commander damage, poison, tax), shared with the demo |

`HANDOFF.md` has the details: how syncing works, and what each past review
found and fixed.

### Run it

```sh
npm install        # once: test runner and vendoring tools
npx playwright install chromium-headless-shell   # once: the browser the tests use
npm run demo       # the demo, on a Mac (below)
npm run serve      # or a plain local server: http://localhost:8080
```

- **Demo**: `npm run demo` opens a 4-player demo: a table display and two
  phones side by side, with the other two players simulated. The windows
  reload whenever a file changes. Or open
  http://127.0.0.1:8090/split.html for the table and both players in one page, or
  `?demo` / `?demo=table` / `&busy` on any copy of the site.
- **Local games**: a page served by the demo server (`npm run demo`, port 8090)
  uses the demo server's own copy of the sync server at the same address, so
  phones on the same computer play without Cloudflare. `?sync=ws://…` picks another
  sync server, but only on a local page. To try the local build on a real phone,
  reach the demo server through an https address that forwards to it (a tunnel or
  reverse proxy) and start it with `DEMO_ORIGINS=<that address>`; see `scripts/demo-server.mjs`.
- **Real games from your own server**: other phones need the page over HTTPS.
  Browsers only allow the hashing the connection uses (`crypto.subtle`), the
  screen wake lock and notifications on HTTPS or localhost.

### Test

```sh
npm test           # syntax check, then the Playwright suite (about 320 tests)
npm run check      # syntax check only
```

- The tests drive several phones at once in Playwright's Chrome headless shell,
  against the test server's copy of the sync server (`scripts/demo-server.mjs`
  running `server/room-core.js`). `?testroom` turns on test hooks in
  `app/serverroom.js`: `?lat=` delays messages, `window.__offline` makes a phone
  act asleep, `window.__dropReplies` loses replies. A hostile phone is a raw
  connection to the room (`inject` in `tests/helpers.mjs`).
- Test pages run the app's waiting timers (grace periods, retries,
  animations) 10× faster; touch timings and real games are unaffected. Waits
  in the tests are written in real-game milliseconds and scaled by `wait()`
  in `tests/helpers.mjs`.
- A Claude Code hook (`.claude/settings.json`) runs `npm test` before every
  `git commit`. For commits made by hand, enable the same check with
  `git config core.hooksPath .githooks`.

### Vendored code

The QR code generator is vendored as an ESM bundle in `vendor/`. To update it:

```sh
npm install
npm run vendor
```

## Deploy

The sync server, from `server/` (needs a Cloudflare account; the free plan is
enough):

```sh
cd server
npx wrangler login
npx wrangler deploy
```

Put the address it prints (`wss://biorhythm-sync.<your-subdomain>.workers.dev`)
in `SYNC_URL` in `app/env.js`, and the site's address in `ALLOWED_ORIGINS` in
`server/wrangler.toml`.

Call-backs pushed to locked phones need a key pair (VAPID). The public half is
`VAPID_PUBLIC` in `app/env.js`; the private half is the Worker's secret, set
once from `server/` (without it, call-backs reach only phones whose app is
still running):

```sh
npx wrangler secret put VAPID_PRIVATE_KEY < ~/.config/biorhythm/vapid-private.jwk.json
```

A new pair: `node -e` with `crypto.generateKeyPairSync('ec', {namedCurve: 'P-256'})`,
the private key exported as a JWK, the public one as the last 65 bytes of its
SPKI form in base64url. Phones signed up with the old key sign up again on
their next break.

After that it deploys itself: a `git push` to `main` that changes `server/`
deploys the sync server first, from the commit being pushed, and stops the push
if the deploy fails (`.githooks/pre-push`; set up once with
`git config core.hooksPath .githooks` and `npx wrangler login`). That goes only
for the repository on GitHub the site is published from (your checkout's
`origin`): a push anywhere else, or `git push --dry-run`, deploys nothing and
says so. If `main` there has commits you haven't fetched, the push is stopped
before anything is deployed, so that an older server never goes live: fetch them
first. To push without deploying: `SKIP_WORKER_DEPLOY=1 git push`. The next push
to `main` from the same checkout then deploys it. By hand:
`scripts/deploy-worker.sh HEAD`.

The site: serve the repo root from GitHub Pages (Settings → Pages → Deploy from branch →
`main` / root). `.nojekyll` is included. The service worker (`sw.js`) exists
only for call-back notifications (from the app, and from pushes). It caches nothing, so a reload
always gets the latest version.

## Licence and credits

MIT, see `LICENSE`. Bundled code and its licences are listed in
`THIRD_PARTY_NOTICES.md`. Card data and art come from
[Scryfall](https://scryfall.com); card art is copyright its artists and Wizards
of the Coast. BioRhythm is unofficial Fan Content, not approved or endorsed by
Wizards.
