import {defineConfig, devices} from '@playwright/test'

// Whole-flow walks through the app (flows/), for layout bugs the unit-style suite in tests/ doesn't
// look for: controls covering each other, things under the keyboard, sideways scrolling.
// Not part of `npm test` or the commit hook: run on request with `npm run test:flow`.
// Scryfall is faked (flows/scryfall.mjs), so the runs are repeatable and cost Scryfall nothing.
export default defineConfig({
  testDir: 'flows',
  timeout: process.env.FLOW_SLOW ? 300000 : 60000,
  fullyParallel: true,
  workers: '75%',
  reporter: [['list']],
  // FLOW_SLOW=ms pauses that long before each action, to watch a recording (FLOW_VIDEO, flows/layout.mjs)
  use: {baseURL: 'http://127.0.0.1:8097', headless: true, trace: 'off', reducedMotion: 'reduce', launchOptions: {slowMo: +(process.env.FLOW_SLOW ?? 0)}},
  projects: [
    {name: 'phone 390x844', use: {viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true}},
    {name: 'small 360x640', use: {viewport: {width: 360, height: 640}, hasTouch: true, isMobile: true}},
    {name: 'iPhone 13', use: {...devices['iPhone 13'], browserName: 'chromium'}},
  ],
  webServer: {command: 'node scripts/demo-server.mjs 8097 --no-reload', url: 'http://127.0.0.1:8097/', reuseExistingServer: false, timeout: 15000},
})
