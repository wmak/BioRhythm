# BioRhythm

**New session? Read `HANDOFF.md` first** (how it fits together, releasing the server, recent work, preferences).

- Run `npm test` before every commit (syntax check + Playwright suite against the local demo server; ~30s). A Claude Code hook in `.claude/settings.json` runs it automatically before any `git commit` and blocks the commit if it fails.
- Never skip, delete or weaken a test to make it pass. If a test catches a real bug, fix the app or report the bug.
- For visual checks use the demo: `npm run demo` (two phone-sized Chrome windows) or http://127.0.0.1:8090/split.html (table + player side by side). Don't save screenshot files unless asked.
- Plain git commits are covered by `.githooks/pre-commit` once the repo exists (`git config core.hooksPath .githooks`).
