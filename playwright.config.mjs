import {defineConfig} from '@playwright/test'

// Runs against the local demo server: its message bus stands in for the network (?testroom),
// so no public relays are needed. Uses the Chrome installed on this Mac.
export default defineConfig({
  testDir: 'tests',
  timeout: 45000,
  fullyParallel: true,
  workers: 4,
  reporter: [['list']],
  use: {baseURL: 'http://127.0.0.1:8099', channel: 'chrome', headless: true, trace: 'off', viewport: {width: 390, height: 844}},
  webServer: {command: 'node scripts/demo-server.mjs 8099 --no-reload', url: 'http://127.0.0.1:8099/', reuseExistingServer: false, timeout: 15000},
})
