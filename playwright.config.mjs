import {defineConfig} from '@playwright/test'

// Runs against the local demo server, which runs the same game server as the real one (?testroom),
// so no public relays are needed. Test pages run the app's waiting timers 10x faster (SPEED in
// app/env.js), so the suite is CPU-bound. It uses Playwright's Chrome headless shell, much lighter
// per page than full Chrome (install once: npx playwright install chromium-headless-shell), with
// three quarters of the cores as workers (a worker per core is only ~10% faster, and its
// contention makes timing tests such as hold-to-repeat flaky).
export default defineConfig({
  testDir: 'tests',
  timeout: 20000,
  fullyParallel: true,
  workers: '75%',
  reporter: [['list']],
  use: {baseURL: 'http://127.0.0.1:8099', headless: true, trace: 'off', viewport: {width: 390, height: 844}, reducedMotion: 'reduce'},
  webServer: {command: 'node scripts/demo-server.mjs 8099 --no-reload', url: 'http://127.0.0.1:8099/', reuseExistingServer: false, timeout: 15000},
})
