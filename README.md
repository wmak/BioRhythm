# BioRhythm

A phone-first life counter for tabletop card games. Every player opens the page
on their own phone, joins the same room (4-letter code or QR), and controls
their own life total. Everyone sees everyone's totals live.

It's a fully static site: no backend. Phones find each other with
[Trystero](https://github.com/dmotz/trystero) (signaling over public Nostr
relays), then sync directly over encrypted WebRTC.

## How it plays

- **Start a game**: pick 20 / 30 / 40 life, get a room code.
- **1v1**: pick "1v1" when starting a game (or switch it in the ⋯ menu). Both totals sit at the top with − / + each, and every change to either total is listed underneath. No commander damage or commander tax in 1v1; poison still counts.
- **Join**: type the code, or scan the QR from the host's phone (`#CODE` links join directly).
- **Your panel**: tap left half −1, right half +1; hold for ±5 repeating.
- **Commander damage**: the box under your life total has a chip per opponent; tap it to log damage from their commander (or each partner separately). It also comes off your life; 21 from any one commander is flagged as lethal.
- **Opponents**: tap the left or right half of an opponent's card to change their life (their phone applies it, so totals never conflict).
- **Log**: life history for everyone, grouping rapid taps and showing who made each change.
- **Your look**: colour (presets or custom) and commander art per commander, saved on the phone in localStorage. A small thumbnail of the art is shared with the table.
- **Partners**: pick "One" or "Partners" in the lobby or the ⋯ menu.
- **↺**: reset the game (with confirmation). **⋯ menu**: commanders, look, leave.
- Refreshing the page keeps your total; the screen stays awake during a game.

## Develop

- **Demo**: `npm run demo` (or `scripts/demo.sh`) opens a 4-player demo on this Mac: a table-display window and a player window, phone-sized, side by side, reloading themselves whenever a file changes. Or open `?demo` / `?demo=table` in any browser.

No build step for the app itself. Dependencies are vendored as ESM bundles in
`vendor/`. To update them:

```sh
npm install
npm run vendor
npm run serve   # http://localhost:8080
```

## Deploy

Serve the repo root from GitHub Pages (Settings → Pages → Deploy from branch →
`main` / root). `.nojekyll` is included.
