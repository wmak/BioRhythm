import {test, expect} from '@playwright/test'
import {phone, host, join, table, myLife, card, tapHalf, openCreate, wait, newLogLine, shown, showCmd, answer, openReset} from './helpers.mjs'

// Bug pass, 2026-12-09: rooms nobody started, game links, the table's Log, rolls under clock
// skew, phones next to a table, and the table's connection page.

const GRACE = 4500 // a little over GAME_GRACE_MS
// A code no other test (or repeat of this one) is using
const freshCode = () => Array.from({length: 6}, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join('')

async function newTable(page) {
  await page.goto('/?testroom')
  await openCreate(page)
  await page.locator('#create-table').click()
  await expect(page.locator('#table')).toBeVisible()
  await expect(page.locator('#share-sheet')).toBeVisible() // a new table game invites players
  await page.locator('#share-sheet .sheet-x').click()
  return new URL(page.url()).hash.slice(1)
}

// Only creating makes a game: a code nobody created is refused, so guessing codes finds nothing
test('a code nobody created gets "no such game", by link, typed, or as a table', async ({browser}) => {
  const a = await phone(browser, 'Ann'), t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = freshCode()
  await a.goto(`/?testroom#${code}`)
  await expect(a.locator('#code-error')).toHaveText(`No game ${shown(code)}. Check the code, or start a new game.`)
  await expect(a.locator('#lobby')).toBeVisible()
  await expect(a.locator('#game')).toBeHidden()
  await expect(a.locator('#code')).toHaveValue(shown(code))
  expect(new URL(a.url()).hash).toBe('')
  // Typed, with the dash and in lower case (the last character joins by itself)
  await a.locator('#code-error').evaluate(e => { e.hidden = true })
  await a.locator('#code').fill(shown(code).toLowerCase())
  await expect(a.locator('#code')).toHaveValue(shown(code))
  await expect(a.locator('#code-error')).toBeVisible()
  await expect(a.locator('#lobby')).toBeVisible()
  // As a table display
  await t.goto('/?testroom')
  await t.locator('#join-table').click()
  await t.locator('#code').fill(code)
  await expect(t.locator('#code-error')).toHaveText(`No game ${shown(code)}. Check the code, or start a new game.`)
  await expect(t.locator('#table')).toBeHidden()
  // Starting a real game clears the message
  const real = await host(a)
  await expect(a.locator('#code-error')).toBeHidden()
  expect(real).toHaveLength(6)
})

// The server keeps the game, so someone joining while the host's phone sleeps gets the real game
// at once (before, they waited in a stand-in game until the host woke)
test('joining while the host is asleep gets the real game at once, and nothing is overwritten', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(b)
  await b.locator('#tap-minus').click()
  await b.locator('#tap-minus').click()
  await b.evaluate(() => { window.__offline = true })
  await join(a, code)
  await expect(myLife(a)).toHaveText('20') // the real game's start (host() starts at 20), not 40
  await expect(a.locator('#others .empty', {hasText: 'Nobody has started'})).toHaveCount(0)
  await a.locator('#tap-minus').click()
  await b.evaluate(() => { window.__offline = false })
  await expect(card(a, 'Ben').locator('.l')).toHaveText('18', {timeout: 8000})
  await expect(myLife(a)).toHaveText('19')
  await expect(card(b, 'Ann').locator('.l')).toHaveText('19')
  await expect(myLife(b)).toHaveText('18')
})

test('a game link without a name shows only that game to join; Enter after the name joins it', async ({browser}) => {
  const a = await phone(browser, 'Ann'), n = await phone(browser, '')
  const code = await host(a)
  await n.goto(`/?testroom#${code}`)
  await expect(n.locator('#join-title')).toHaveText(`Join game ${shown(code)}`)
  await expect(n.locator('#new-card')).toBeHidden()
  await expect(n.locator('#join')).toBeInViewport()
  await n.locator('#name').fill('Zed')
  await n.locator('#name').press('Enter')
  await expect(n.locator('#game')).toBeVisible()
  await expect(n.locator('#room-label')).toHaveAttribute('data-code', code)
  await expect(n.locator('#room-label')).toHaveText(code.slice(0, 3))
  await expect(card(a, 'Zed')).toBeVisible()
  // "Start a new game instead" brings the New game card back
  const m = await phone(browser, '')
  await m.goto(`/?testroom#${code}`)
  await m.locator('#show-new').click()
  await expect(m.locator('#new-card')).toBeVisible()
  await expect(m.locator('#create')).toBeVisible() // and it's open, ready to start
  await expect(m.locator('#join-title')).toHaveText('Join')
})

test("table on its own: the Log shows reverts and resets, and a reload doesn't reopen the invite", async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  await newTable(t)
  const seat = t.locator('#seats .seat').nth(2) // bottom row: faces the table phone's user
  await tapHalf(seat, 'left', 3)
  await newLogLine(t) // a new Log line
  await tapHalf(seat, 'left', 2)
  await expect(seat.locator('.seat-life')).toHaveText('35')
  await t.locator('#t-log').click()
  await t.locator('#hist-list .hist-row', {hasText: '−3 → 37'}).click()
  await t.locator('#revert-go').click()
  await expect(seat.locator('.seat-life')).toHaveText('37')
  await t.locator('#t-log').click()
  await expect(t.locator('#hist-list .hist-row').first()).toHaveText(/The table reverted to/)
  await expect(t.locator('#hist-list .hist-row.undone', {hasText: '−2 → 35'})).toBeVisible()
  await t.locator('#hist-sheet .sheet-x').click()
  await t.locator('#t-reset').click()
  await t.locator('#reset').click()
  await expect(seat.locator('.seat-life')).toHaveText('40')
  await t.locator('#t-log').click()
  // The reset, then who goes first (picked by the reset) on top of it
  await expect(t.locator('#hist-list .hist-row').nth(0)).toHaveText(/Table picked a random player/)
  await expect(t.locator('#hist-list .hist-row').nth(1)).toHaveText(/Game reset by Table · everyone at 40/)
  await expect(t.locator('#hist-list .hist-row.prev', {hasText: '−3 → 37'})).toBeVisible()
  await t.locator('#hist-sheet .sheet-x').click()
  await t.reload()
  await expect(t.locator('#table')).toBeVisible()
  await wait(t, 800)
  await expect(t.locator('#share-sheet')).toBeHidden()
})

test("a roll shows everywhere even right after one from a phone whose clock runs ahead", async ({browser}) => {
  const ahead = () => { const real = Date.now.bind(Date); Date.now = () => real() + 8000 }
  const a = await phone(browser, 'Ann', {init: ahead}), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await expect(card(b, 'Ann')).toBeVisible()
  await a.locator('#rng-open').click()
  await a.locator('#rng-dice [data-sides="6"]').click()
  await expect(b.locator('#roll-what')).toHaveText('d6')
  await wait(b, 1000)
  await b.locator('#rng-open').click()
  await b.locator('#rng-dice [data-sides="20"]').click()
  await expect(b.locator('#roll-what')).toHaveText('d20')
  await expect(a.locator('#roll-what')).toHaveText('d20')
  await expect(b.locator('#roll-show')).toBeVisible()
})

test('tapping the QR picture copies the game\'s link, and its corner mark turns to a tick', async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  await t.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const code = await newTable(t)
  await t.locator('#t-share').click()
  const qr = t.locator('#copy-link')
  await expect(qr.locator('#qr svg')).toBeVisible()
  // (anywhere on the picture, not only on the mark)
  await qr.click({position: {x: 30, y: 60}})
  await expect(qr).toHaveClass(/\bcopied\b/)
  await expect(qr).toHaveAttribute('aria-label', 'Link copied')
  expect(await t.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`#${code}$`))
  await expect(qr).not.toHaveClass(/\bcopied\b/, {timeout: 4000})
  // The table's connection page fits its screen with four players' worth of rows: no scrolling
  expect(await t.locator('#share-sheet').evaluate(d => d.scrollHeight <= d.clientHeight)).toBe(true)
})

test("tapping the QR picture where the link can't be copied: the share sheet, or the link selected to copy by hand", async ({browser}) => {
  const a = await phone(browser, 'Ann')
  // No clipboard here (refused): the phone's share sheet, with the game's link
  await a.addInitScript(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error('refused'))
    navigator.share = d => { window.shared = d; return Promise.resolve() }
  })
  const code = await host(a)
  await a.locator('#share').click()
  await a.locator('#copy-link').click()
  await expect.poll(() => a.evaluate(() => window.shared?.url ?? '')).toMatch(new RegExp(`#${code}$`))
  await expect(a.locator('#copy-link')).not.toHaveClass(/\bcopied\b/)
  // The share sheet closed without sharing: that was the person's choice, nothing more
  await a.evaluate(() => { navigator.share = () => Promise.reject(new DOMException('cancelled', 'AbortError')) })
  await a.locator('#copy-link').click()
  await a.waitForTimeout(200)
  await expect(a.locator('#share-url')).toBeHidden()
  // The share sheet refused too: the link shows under the picture, selected
  await a.evaluate(() => { navigator.share = () => Promise.reject(new DOMException('no', 'NotAllowedError')) })
  await a.locator('#copy-link').click()
  await expect(a.locator('#share-url')).toBeVisible()
  await expect.poll(() => a.evaluate(() => getSelection().toString())).toMatch(new RegExp(`#${code}$`))
  // Opened again: the picture alone, until a copy fails again
  await a.locator('#share-sheet .sheet-x').click()
  await a.locator('#share').click()
  await expect(a.locator('#share-url')).toBeHidden()
  // No share sheet at all: the link, as well
  await a.evaluate(() => { delete navigator.share; Object.defineProperty(navigator, 'share', {value: undefined}) })
  await a.locator('#copy-link').click()
  await expect(a.locator('#share-url')).toBeVisible()
  // A copy that works after all: the picture alone again
  await a.evaluate(() => { navigator.clipboard.writeText = () => Promise.resolve() })
  await a.locator('#copy-link').click()
  await expect(a.locator('#copy-link')).toHaveClass(/\bcopied\b/)
  await expect(a.locator('#share-url')).toBeHidden()
})

test("the join QR's code label never hides an alignment pattern: on a larger code it goes under the picture", async ({browser}) => {
  const p = await phone(browser, 'Ann')
  await p.goto('/?testroom')
  const r = await p.evaluate(async () => {
    const q = await import('/app/qr.js')
    const has = svg => /<rect x=/.test(svg) // (the label's white box in the middle)
    const short = 'https://example.github.io/BioRhythm/#K7QM3X', long = 'https://a-much-longer-host-name.example-tailnet.ts.net/BioRhythm/app/#K7QM3X'
    return {
      // (where the QR standard puts them: version 2, 7 and 14)
      v2: q.alignmentCentres(25), v7: q.alignmentCentres(45).map(a => `${a.r},${a.c}`), v14: q.alignmentCentres(73).length,
      hides: [25, 33, 37, 41, 45, 49, 57].map(n => q.labelHidesAlignment(n)),
      short: has(q.joinQrSvg(short, 'K7QM3X')), long: has(q.joinQrSvg(long, 'K7QM3X')), longCode: q.joinQrSvg(long, 'K7QM3X').includes('K7Q-M3X'),
    }
  })
  expect(r.v2).toEqual([{r: 18, c: 18}])
  expect(r.v7).toEqual(['6,22', '22,6', '22,22', '22,38', '38,22', '38,38'])
  expect(r.v14).toBe(13)
  // Versions 2 to 6 have none in the middle; from 7 on there's one under the label
  expect(r.hides).toEqual([false, false, false, false, true, true, true])
  expect(r).toMatchObject({short: true, long: false, longCode: true})
})

test('the table\'s connection page fits six phones: the list goes to two columns, status shown by icon', async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await newTable(t)
  const names = ['Ash', 'Sam', 'Mira', 'Tobias', 'Lou', 'Kit']
  const phones = []
  for (const n of names) { const p = await phone(browser, n); await join(p, code); phones.push(p) }
  await expect(t.locator('#seats .seat-name')).toHaveCount(6)
  await t.locator('#t-share').click()
  const who = t.locator('#share-who .who')
  await expect(who).toHaveCount(7)
  // Two columns: the first two rows side by side
  const [a, b] = [await who.nth(0).boundingBox(), await who.nth(1).boundingBox()]
  expect(Math.abs(a.y - b.y)).toBeLessThan(2)
  expect(b.x).toBeGreaterThan(a.x + a.width)
  await expect(t.locator('#share-who .who-ic.you')).toHaveCount(1)
  await expect(t.locator('#share-who .who-ic.on')).toHaveCount(6)
  await expect(who.filter({hasText: 'Ash'}).getByRole('button', {name: 'Remove Ash'})).toBeVisible()
  expect(await t.locator('#share-sheet').evaluate(d => d.scrollHeight <= d.clientHeight)).toBe(true)
  // A phone that goes away: its icon turns to asleep
  await phones[5].context().close()
  await expect(who.filter({hasText: 'Kit'}).locator('.who-ic.asleep')).toBeVisible({timeout: 15000})
})

test('a table phone held upright keeps clear of the camera cut-out on the phone\'s top edge, not the table\'s', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  const t = await phone(browser, 'Table', {width: 390, height: 844})
  const code = await host(a)
  await table(t, code)
  await expect(t.locator('#table')).toHaveClass(/\blandscape\b/)
  // A cut-out 30px deep on the phone's top edge, as Android reports in full screen
  await t.evaluate(() => document.documentElement.style.setProperty('--sat', '30px'))
  const box = sel => t.locator(sel).evaluate(el => { const r = el.getBoundingClientRect(); return {top: r.top, left: r.left, right: r.right, bottom: r.bottom} })
  const bar = await box('#table .bar'), seats = await box('#seats')
  // Turned on its side, the table's top bar runs down the phone's right edge, with no strip
  // beside it …
  expect(bar.right).toBeGreaterThan(385)
  // … and nothing comes within 30px of the phone's top edge
  expect(Math.min(bar.top, seats.top)).toBeGreaterThanOrEqual(30)
  // That changed the seats' size with no resize event (as Android's bars coming and going in full
  // screen do): each seat's turned insides still fill it exactly, then and after it goes again
  const fits = () => t.evaluate(() => [...document.querySelectorAll('#seats .seat')].every(s => {
    const inner = s.firstElementChild, rot = +inner.dataset.rot, side = rot === 90 || rot === 270
    return parseFloat(inner.style.width) === (side ? s.offsetHeight : s.offsetWidth) &&
      parseFloat(inner.style.height) === (side ? s.offsetWidth : s.offsetHeight)
  }))
  await expect.poll(fits).toBe(true)
  await t.evaluate(() => document.documentElement.style.setProperty('--sat', '0px'))
  await expect.poll(fits).toBe(true)
})

test('a pick runs across the players even on a phone that showed a later-numbered one in an earlier game under the same code', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben'), c = await phone(browser, 'Cat')
  const code = await host(a)
  await join(b, code)
  await join(c, code)
  // Ben's and Cat's phones at real speed (a pick heard more than 1.9 s late skips to its winner, and
  // at test speed that's 0.19 s, which a busy machine can take), each remembering a pick far along
  // an earlier game's Log under this code (the local server restarted, or the code used again):
  // Ben's as it was saved before, Cat's as it's saved now
  for (const [p, old] of [[b, 987], [c, {game: 1, n: 987}]]) {
    await p.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify(v)), [`biorhythm:shown:${code}`, old])
    await p.goto(`/?testroom&speed=1#${code}`)
    await expect(card(p, 'Ann')).toBeVisible()
  }
  // Ann asks for a random opponent: the run across the cards plays on both phones
  await a.locator('#rng-open').click()
  await a.locator('#rng-opp').click()
  for (const p of [b, c]) await expect(p.locator('.first-hi')).toHaveCount(1, {timeout: 3000})
  for (const p of [b, c]) await expect(p.locator('.first-win')).toHaveCount(1, {timeout: 5000})
})

test('a reset picks who goes first, marked on every screen until anything happens in the game', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a)
  await join(b, code)
  await table(t, code)
  await b.locator('#tap-minus').click() // a game under way: someone's life has changed
  await openReset(a)
  await a.locator('#reset').click()
  // The same player marked on both phones and on the table, with its "goes first" badge …
  const winner = async page => (await page.locator('.first-win').count()) === 1
    ? page.locator('.first-win').evaluate(el => el.querySelector('.n, .me-name, .seat-name')?.textContent?.trim() ?? '')
    : ''
  // (anyone playing: Ann, Ben, or one of the table's own seats, players without a phone)
  await expect.poll(() => winner(a), {timeout: 8000}).toMatch(/^(Ann|Ben|Seat \d+)$/)
  const who = await winner(a)
  for (const p of [b, t]) await expect.poll(() => winner(p)).toBe(who)
  for (const p of [a, b, t]) await expect(p.locator('.first-badge')).toHaveText('goes first')
  // … for longer than a pick's few seconds' glow
  await wait(t, 5000)
  for (const p of [a, b, t]) await expect(p.locator('.first-win')).toHaveCount(1)
  // The first thing that happens (a change on the other phone) clears it everywhere
  await b.locator('#tap-minus').click()
  for (const p of [a, b, t]) {
    await expect(p.locator('.first-win')).toHaveCount(0)
    await expect(p.locator('.first-badge')).toHaveCount(0)
  }
})

test('"goes first" ends on a phone at its own change, even one still on its way (offline)', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await b.locator('#tap-minus').click()
  await openReset(a)
  await a.locator('#reset').click()
  await expect(b.locator('.first-badge')).toHaveText('goes first', {timeout: 8000})
  await b.context().setOffline(true)
  await expect(b.locator('#status-dot')).toHaveClass(/down/)
  await b.locator('#tap-minus').click()
  await expect(b.locator('.first-badge')).toHaveCount(0)
  await expect(b.locator('.first-win')).toHaveCount(0)
  // Ann hasn't heard of it yet: still marked there until it arrives
  await expect(a.locator('.first-badge')).toHaveText('goes first')
  await b.context().setOffline(false)
  await expect(a.locator('.first-badge')).toHaveCount(0, {timeout: 10000})
})

test('a table seat shows how much its life just changed by, for a moment, whoever changed it', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a)
  await join(b, code)
  // The table at real speed: the change shows for 1.6 s
  await t.goto('/?testroom&speed=1')
  await t.locator('#join-table').click()
  await t.locator('#code').fill(code)
  await expect(t.locator('#table')).toBeVisible()
  if (await t.locator('#share-sheet').isVisible()) await t.locator('#share-sheet .sheet-x').click()
  const seat = name => t.locator('#seats .seat', {has: t.locator('.seat-name', {hasText: name})})
  await expect(seat('Ben')).toBeVisible()
  await expect(t.locator('.seat-delta')).toHaveCount(0)
  // Ben loses 3 on his phone, quickly: one running total on his seat
  for (let k = 0; k < 3; k++) await b.locator('#tap-minus').click()
  await expect(seat('Ben').locator('.seat-delta')).toHaveText('−3')
  await expect(seat('Ben').locator('.seat-delta')).toHaveClass(/\bneg\b/)
  // On the side of the seat that takes life away, in the seat's own frame (its − side), level with
  // the number, and in place of the faint −
  const where = s => s.locator('.seat-delta').evaluate(d => {
    const tile = d.parentElement, life = tile.querySelector('.seat-life')
    // (on the screen, then turned back into the seat's frame)
    const rot = +tile.closest('.seat-inner').dataset.rot || 0, rad = -rot * Math.PI / 180
    const mid = el => { const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2
      return {x: x * Math.cos(rad) - y * Math.sin(rad), y: x * Math.sin(rad) + y * Math.cos(rad)} }
    const m = mid(d), l = mid(life)
    return {side: m.x < l.x - life.offsetWidth / 2 ? 'left' : m.x > l.x + life.offsetWidth / 2 ? 'right' : 'over',
      level: Math.abs(m.y - l.y) < 4,
      hint: getComputedStyle(tile.querySelector(d.classList.contains('neg') ? '.seat-h.minus' : '.seat-h.plus')).visibility}
  })
  expect(await where(seat('Ben'))).toEqual({side: 'left', level: true, hint: 'hidden'})
  await expect(seat('Ann').locator('.seat-delta')).toHaveCount(0)
  // Ann gains 2 from the table itself (while Ben's still shows: each seat its own)
  await tapHalf(seat('Ann'), 'right', 2)
  await expect(seat('Ann').locator('.seat-delta')).toHaveText('+2')
  await expect(seat('Ann').locator('.seat-delta')).toHaveClass(/\bpos\b/)
  expect(await where(seat('Ann'))).toEqual({side: 'right', level: true, hint: 'hidden'})
  // … and they go by themselves
  for (const n of ['Ben', 'Ann']) await expect(seat(n).locator('.seat-delta')).toHaveCount(0, {timeout: 4000})
  // While the table's screen is off, what changes isn't kept for when it's back: no "−5" then for
  // a change nobody saw happen
  const setHidden = on => t.evaluate(on => {
    Object.defineProperty(document, 'hidden', {configurable: true, get: () => on})
    document.dispatchEvent(new Event('visibilitychange'))
  }, on)
  await setHidden(true)
  // (one change of 5, and looked at straight after the screen is back: well inside the 1.6 s a
  // change would show for)
  const before = +(await myLife(b).textContent())
  await b.evaluate(async () => (await import('/app/sync.js')).changeLife(-5))
  await expect(seat('Ben').locator('.seat-life')).toHaveText(String(before - 5))
  await setHidden(false)
  expect(await seat('Ben').locator('.seat-delta').count()).toBe(0)
  // … and the next change shows as itself
  await b.locator('#tap-minus').click()
  await expect(seat('Ben').locator('.seat-delta')).toHaveText('−1')
})

test('a seat\'s ⚔ ☠ panel, turned to face its player, fits the screen as it\'s seen (not the screen with the browser\'s bar hidden)', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  // A phone lying on the table, upright: touch, so seats (and their panels) face their players
  const ctx = await browser.newContext({viewport: {width: 391, height: 731}, hasTouch: true, isMobile: true})
  await ctx.addInitScript(() => localStorage.setItem('biorhythm:name', JSON.stringify('Table')))
  const t = await ctx.newPage()
  const code = await host(a)
  await table(t, code)
  // Shown with the browser's bar: less to see than the whole screen (100vh on Android)
  await t.evaluate(() => { document.getElementById('seat-overlay').style.bottom = '138px' })
  await expect(t.locator('#seats .cmd-map-slot')).toHaveCount(4) // (each seat's way into its panel)
  for (let i = 0; i < await t.locator('#seats .cmd-map-slot').count(); i++) {
    await t.locator('#seats .cmd-map-slot').nth(i).click()
    await expect(t.locator('#seat-overlay')).toBeVisible()
    const fit = await t.evaluate(() => {
      const o = document.getElementById('seat-overlay').getBoundingClientRect(), p = document.getElementById('seat-panel').getBoundingClientRect()
      return [p.left >= o.left - 1, p.top >= o.top - 1, p.right <= o.right + 1, p.bottom <= o.bottom + 1, Math.round(p.width * p.height) >= Math.round(o.width * o.height) - 2]
    })
    expect(fit).toEqual([true, true, true, true, true]) // inside it, and all of it
    await t.locator('#seat-panel-close').click()
    await expect(t.locator('#seat-overlay')).toBeHidden()
  }
})

test('on an upright table phone the connection page is turned with the table, in its two columns', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  const t = await phone(browser, 'Table', {width: 391, height: 731})
  const code = await host(a)
  await table(t, code)
  await expect(t.locator('#table')).toHaveClass(/\blandscape\b/)
  await t.locator('#t-share').click()
  await expect(t.locator('#share-sheet')).toBeVisible()
  await expect(t.locator('html')).toHaveClass(/\btable-turned\b/)
  const box = sel => t.locator(sel).evaluate(el => { const r = el.getBoundingClientRect(); return {top: r.top, bottom: r.bottom, left: r.left, right: r.right} })
  // Turned a quarter clockwise, the page's left column (the QR) is nearer the phone's top, its
  // right column (the connection and players) nearer its bottom; its heading on the phone's right
  const qr = await box('#share-sheet > .qr-wrap'), who = await box('#share-sheet > .share-who'), h = await box('#share-sheet > h2')
  expect(qr.bottom).toBeLessThanOrEqual(who.top + 1)
  expect(h.left).toBeGreaterThan(qr.right - 1)
  // The whole page on the screen, no scrolling
  const sheet = await box('#share-sheet')
  expect([Math.round(sheet.left), Math.round(sheet.top), Math.round(sheet.right), Math.round(sheet.bottom)]).toEqual([0, 0, 391, 731])
  expect(await t.locator('#share-sheet').evaluate(s => s.scrollHeight <= s.clientHeight)).toBe(true)
  // Closed and left, nothing turned stays behind for the rest of the app
  await t.locator('#share-sheet .sheet-x').click()
  await t.locator('#t-exit').click()
  await expect(t.locator('#lobby')).toBeVisible()
  await expect(t.locator('html')).not.toHaveClass(/\btable-(turned|wide)\b/)
})

test('on an upright table phone the dice page and a roll\'s result are turned with the table', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  const t = await phone(browser, 'Table', {width: 391, height: 731})
  const code = await host(a)
  await table(t, code)
  await expect(t.locator('html')).toHaveClass(/\btable-turned\b/)
  await t.locator('#t-first').click()
  await expect(t.locator('#rng-sheet')).toBeVisible()
  const box = sel => t.locator(sel).evaluate(el => { const r = el.getBoundingClientRect(); return {top: r.top, bottom: r.bottom, left: r.left, right: r.right} })
  // Turned a quarter clockwise: the heading on the phone's right, the dice in one row running down
  // the phone (the coin nearest its top, the d20 nearest its bottom), the whole page on the screen
  const h = await box('#rng-sheet > h2'), coin = await box('#rng-dice [data-sides="2"]'), d20 = await box('#rng-dice [data-sides="20"]')
  expect(h.left).toBeGreaterThan(coin.right - 1)
  expect(coin.bottom).toBeLessThanOrEqual(d20.top)
  expect(Math.abs(coin.left - d20.left)).toBeLessThan(2)
  const sheet = await box('#rng-sheet')
  expect([Math.round(sheet.left), Math.round(sheet.top), Math.round(sheet.right), Math.round(sheet.bottom)]).toEqual([0, 0, 391, 731])
  expect(await t.locator('#rng-sheet').evaluate(s => s.scrollHeight <= s.clientHeight)).toBe(true)
  // A roll's result over the table: turned too, its number reading along the phone's length
  await t.locator('#rng-dice [data-sides="20"]').click()
  await expect(t.locator('#roll-show')).toBeVisible()
  const v = await box('#roll-v'), by = await box('#roll-by')
  expect(by.right).toBeLessThanOrEqual(v.left + 1) // (the "by" line under the number: on its left, turned)
})

test('a bottom bar Android starts reporting with no resize, while the page already stops above it, leaves no empty strip', async ({browser}) => {
  // A Pixel in Chrome after leaving full screen: the page is 391×731 on a 391×869 screen (the bars
  // are outside it), and the first tap makes Chrome report 43px for the bottom bar, with no resize
  const ctx = await browser.newContext({viewport: {width: 391, height: 731}, hasTouch: true, isMobile: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36'})
  await ctx.addInitScript(() => {
    localStorage.setItem('biorhythm:name', JSON.stringify('Table'))
    for (const [k, v] of [['width', 391], ['height', 869]]) Object.defineProperty(screen, k, {get: () => v})
  })
  const a = await phone(browser, 'Ann')
  const code = await host(a)
  const t = await ctx.newPage()
  await table(t, code)
  const seatsH = () => t.locator('#seats').evaluate(el => Math.round(el.getBoundingClientRect().height))
  const full = await seatsH()
  // Long after the page settled (app/insets.js looks once more half a second after it starts; a
  // real-time timer, so not wait(), which test speed shortens)
  await t.waitForTimeout(800)
  // The browser's bar room, as env(safe-area-inset-bottom) gives it (the probe is what measures it)
  await t.locator('#sab-probe').evaluate(el => { el.style.paddingBottom = '43px' })
  await expect(t.locator('html')).toHaveClass(/\bno-sab\b/)
  await expect.poll(seatsH).toBe(full)
})

test('each table seat shows a map of the table under its life, every commander\'s damage where that player sits', async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await newTable(t)
  const names = ['Ash', 'Sam', 'Mira', 'Tobias']
  const ps = []
  for (const n of names) { const p = await phone(browser, n); await join(p, code); ps.push(p) }
  await expect(t.locator('#seats .seat-name')).toHaveCount(4)
  // No commander damage yet: no maps; in each map's place a ⚔ ☠ button, the seat's way into its
  // ⚔ ☠ panel (and no other button for it)
  await expect(t.locator('#seats .seat-life')).toHaveCount(4)
  await expect(t.locator('.cmd-map')).toHaveCount(0)
  await expect(t.locator('#seats .cmd-map-slot > .cmd-open')).toHaveText(Array(4).fill('⚔ ☠'))
  await expect(t.locator('#seats .seat-more')).toHaveCount(0)
  const samBefore = await t.locator('#seats .seat', {has: t.locator('.seat-name', {hasText: 'Sam'})}).locator('.seat-life').evaluate(l => parseFloat(getComputedStyle(l).fontSize))
  // Ash records 3 from Sam
  await showCmd(ps[0])
  const tiles = ps[0].locator('#me-cmdbox .cmd-chip')
  await expect(tiles).toHaveCount(3, {timeout: 8000})
  const fromSam = ps[0].locator('#me-cmdbox .cmd-cell', {hasText: 'Sam'}).locator('.cmd-chip')
  await tapHalf(fromSam, 'right', 3)
  await expect(fromSam.locator('.cmd-chip-val')).toHaveText('3')
  const seat = n => t.locator('#seats .seat', {has: t.locator('.seat-name', {hasText: n})})
  const map = seat('Ash').locator('.cmd-map')
  await expect(map.locator('.cmd-cell-map')).toHaveCount(4)
  // Only Ash has taken any: only Ash's seat has a map, in place of its button; the others keep theirs
  await expect(t.locator('.cmd-map')).toHaveCount(1)
  await expect(seat('Ash').locator('.cmd-open')).toHaveCount(0)
  await expect(t.locator('#seats .cmd-open')).toHaveCount(3)
  await expect(map.locator('.cmd-cell-map.self')).toHaveText('me')
  // The button is lower than the map: a seat's number is larger until it has a map
  // (polled: a redraw can replace the number between finding it and reading it)
  const size = n => seat(n).locator('.seat-life').evaluate(l => parseFloat(getComputedStyle(l).fontSize))
  await expect.poll(() => size('Sam')).toBeCloseTo(samBefore, 0)
  await expect.poll(() => size('Ash')).toBeLessThan(samBefore)
  // Under the life total (in the seat's own frame: the map's slot follows the number)
  expect(await seat('Ash').locator('.seat-life').evaluate(l => l.nextElementSibling?.className)).toBe('cmd-map-slot')
  await expect(map.locator('.cmd-cell-map', {hasText: '3'})).toHaveCount(1, {timeout: 8000})
  // The cells sit like the seats: Sam's cell is from Ash's as Sam's seat is from Ash's
  // (read in one go in the page, polled: a redraw can replace the map between reads)
  const signs = () => t.evaluate(() => {
    const seatOf = n => [...document.querySelectorAll('#seats .seat')].find(s => s.querySelector('.seat-name')?.textContent === n)
    const mid = el => { const r = el.getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + r.height / 2} }
    const ash = seatOf('Ash'), sam = seatOf('Sam'), map = ash?.querySelector('.cmd-map')
    const self = map?.querySelector('.self'), three = [...(map?.querySelectorAll('.cmd-cell-map') ?? [])].find(c => c.textContent === '3')
    if (!sam || !self || !three) return null
    const [sa, ss, ca, cs] = [mid(ash), mid(sam), mid(self), mid(three)]
    const s = v => Math.sign(Math.round(v / 4))
    return {cell: [s(cs.x - ca.x), s(cs.y - ca.y)], seat: [s(ss.x - sa.x), s(ss.y - sa.y)]}
  })
  await expect.poll(async () => { const r = await signs(); return r && JSON.stringify(r.cell) === JSON.stringify(r.seat) }).toBe(true)
  // The map has it all: no worst-damage badge besides
  await expect(seat('Ash').locator('.seat-badge')).toHaveCount(0)
  // Tapping the map opens Ash's ⚔ ☠ panel (and doesn't change Ash's life)
  const ashLife = await seat('Ash').locator('.seat-life').textContent()
  await seat('Ash').locator('.cmd-map-slot').click()
  await expect(t.locator('#seat-overlay')).toBeVisible()
  await expect(t.locator('#seat-panel-name')).toHaveText('Ash')
  await t.locator('#seat-panel-close').click()
  await expect(t.locator('#seat-overlay')).toBeHidden()
  await expect(seat('Ash').locator('.seat-life')).toHaveText(ashLife)
  // Poison sits beside the map, in its row: no badge under it, and the map no smaller for it
  // (polled until it's laid out: a redraw can catch it detached, 0 by 0)
  const mapSize = () => seat('Ash').locator('.cmd-map-box').evaluate(b => [b.offsetWidth, b.offsetHeight].map(Math.round))
  let before
  await expect.poll(async () => (before = await mapSize())[0]).toBeGreaterThan(0)
  await expect(seat('Ash').locator('.cmd-poison')).toHaveCount(0)
  await seat('Ash').locator('.cmd-map-slot').click()
  await t.locator('#seat-poison-start').click()
  await t.locator('#seat-panel-close').click()
  const pz = seat('Ash').locator('.cmd-map-slot .cmd-poison')
  await expect(pz).toHaveText('☠1', {timeout: 8000})
  await expect(seat('Ash').locator('.seat-badge')).toHaveCount(0)
  await expect.poll(mapSize).toEqual(before)
  const row = await seat('Ash').locator('.cmd-map-slot').evaluate(s => {
    const [box, p] = [s.querySelector('.cmd-map-box'), s.querySelector('.cmd-poison')]
    return {after: p.offsetLeft >= box.offsetLeft + box.offsetWidth, level: Math.abs((p.offsetTop + p.offsetHeight / 2) - (box.offsetTop + box.offsetHeight / 2)) < 2,
      inside: s.offsetWidth <= s.parentElement.clientWidth}
  })
  expect(row).toEqual({after: true, level: true, inside: true})
  // On a break: ☕ on the map's other side, in the same row; the number keeps its size
  const lifeSize = n => seat(n).locator('.seat-life').evaluate(l => parseFloat(getComputedStyle(l).fontSize))
  const ashBefore = await lifeSize('Ash')
  await ps[0].evaluate(async () => (await import('/app/sync.js')).setBreakOn(true))
  await expect(seat('Ash').locator('.cmd-map-slot .cmd-break')).toHaveCount(1, {timeout: 8000})
  await expect(seat('Ash').locator('.seat-badge')).toHaveCount(0)
  const brk = await seat('Ash').locator('.cmd-map-slot').evaluate(s => {
    const [box, b] = [s.querySelector('.cmd-map-box'), s.querySelector('.cmd-break')]
    return {before: b.offsetLeft + b.offsetWidth <= box.offsetLeft, inside: s.offsetWidth <= s.parentElement.clientWidth}
  })
  expect(brk).toEqual({before: true, inside: true})
  await expect.poll(() => lifeSize('Ash')).toBeCloseTo(ashBefore, 0)
  await ps[0].evaluate(async () => (await import('/app/sync.js')).setBreakOn(false))
  await expect(seat('Ash').locator('.cmd-break')).toHaveCount(0, {timeout: 8000})
  // Arranging the seats: the map stays as it is (no old-style worst-damage badge instead), only to
  // look at: tapping it picks the seat to swap rather than opening the panel; with no damage yet,
  // nothing shows in its place
  await t.locator('#t-seats').click()
  await expect(t.locator('.cmd-map')).toHaveCount(1)
  await expect(t.locator('#seats .seat-badge')).toHaveCount(0)
  await expect(t.locator('#seats .cmd-open')).toHaveCount(3)
  for (const b of await t.locator('#seats .cmd-open').all()) await expect(b).toBeHidden()
  const ashAt = await seat('Ash').getAttribute('data-i')
  const box = await seat('Ash').locator('.cmd-map-box').boundingBox()
  await t.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(t.locator(`#seats .seat[data-i="${ashAt}"]`)).toHaveClass(/picked/)
  await expect(t.locator('#seat-overlay')).toBeHidden()
  await t.locator(`#seats .seat[data-i="${ashAt}"]`).click() // (the same seat again: nothing moves)
  // The turn button's icon sits in the middle of its button
  const off = await t.locator('#seats .seat-rot').first().evaluate(b => {
    const r = b.getBoundingClientRect(), i = b.querySelector('svg').getBoundingClientRect()
    return Math.max(Math.abs((i.left + i.width / 2) - (r.left + r.width / 2)), Math.abs((i.top + i.height / 2) - (r.top + r.height / 2)))
  })
  expect(off).toBeLessThan(1)
  await t.locator('#t-seats').click()
  await expect(t.locator('.cmd-map')).toHaveCount(1)
  await expect(t.locator('#seats .cmd-open')).toHaveCount(3)
  // The ⚔ ☠ panel lists the others clockwise from the seat
  const clockwise = await t.locator('#seats .seat').evaluateAll(els => {
    const box = document.getElementById('seats').getBoundingClientRect(), cx = box.left + box.width / 2, cy = box.top + box.height / 2
    return els.map(e => { const r = e.getBoundingClientRect(); return {n: e.querySelector('.seat-name').textContent, a: Math.atan2(r.top + r.height / 2 - cy, r.left + r.width / 2 - cx)} }).sort((x, y) => x.a - y.a).map(x => x.n)
  })
  const k = clockwise.indexOf('Ash')
  await seat('Ash').locator('.cmd-map-slot').click()
  await expect(t.locator('#seat-panel-cmd .cmd-cell-name')).toHaveText([...clockwise.slice(k + 1), ...clockwise.slice(0, k)])
})

test("damage from a seat's own commander shows in its own place on the map, and the table can add and change it", async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await newTable(t)
  const ps = []
  for (const n of ['Ash', 'Sam', 'Mira', 'Tobias']) { const p = await phone(browser, n); await join(p, code); ps.push(p) }
  await expect(t.locator('#seats .seat-name')).toHaveCount(4)
  const seat = n => t.locator('#seats .seat', {has: t.locator('.seat-name', {hasText: n})})
  // Ash adds their own commander's tile and takes 2 from it
  await showCmd(ps[0])
  await ps[0].locator('#me-cmdbox .cmd-mine-add').click()
  const mine = ps[0].locator('#me-cmdbox .cmd-cell.mine .cmd-chip')
  await tapHalf(mine, 'right', 2)
  await expect(mine.locator('.cmd-chip-val')).toHaveText('2')
  // The table: a map for Ash (nobody else has hit them), the 2 in Ash's own place
  await expect(seat('Ash').locator('.cmd-map')).toHaveCount(1, {timeout: 8000})
  await expect(seat('Ash').locator('.cmd-cell-map.self')).toHaveText('2')
  await expect(seat('Ash').locator('.cmd-cell-map.self')).toHaveClass(/hit/)
  // Its panel has an Own row with the 2, which the table can change
  await seat('Ash').locator('.cmd-map-slot').click()
  const own = t.locator('#seat-panel-cmd .cmd-cell.mine')
  await expect(own.locator('.cmd-cell-name')).toHaveText('Own')
  await expect(own.locator('.cmd-chip-val')).toHaveText('2')
  await expect(t.locator('#seat-panel-cmd .cmd-mine-add')).toHaveCount(0)
  await own.locator('.cmd-chip').click() // (a tap on its middle: + or −, either way a change)
  await expect(own.locator('.cmd-chip-val')).not.toHaveText('2')
  await t.locator('#seat-panel-close').click()
  // Close to lethal (16): its own place warns, as every other place does
  await expect(seat('Ash').locator('.cmd-cell-map.self')).not.toHaveClass(/warn/)
  await expect(mine.locator('.cmd-chip-val')).not.toHaveText('2', {timeout: 8000}) // (the table's change, on Ash's phone)
  await ps[0].evaluate(async () => { const s = await import('/app/sync.js'); s.changeCmd(s.selfUserId, 0, 16 - (s.me.cmd[s.selfUserId]?.[0] ?? 0)) })
  await expect(seat('Ash').locator('.cmd-cell-map.self')).toHaveText('16', {timeout: 8000})
  await expect(seat('Ash').locator('.cmd-cell-map.self')).toHaveClass(/warn/)
  // A seat with none has a link for it instead, which adds the row: as large as the panel's
  // labels, and under the tiles, not over them
  await seat('Sam').locator('.cmd-open').click()
  await expect(t.locator('#seat-panel-cmd .cmd-cell.mine')).toHaveCount(0)
  const link = await t.locator('#seat-panel-cmd').evaluate(g => {
    const a = g.querySelector('.cmd-mine-add'), chips = [...g.querySelectorAll('.cmd-chip')]
    return {font: parseFloat(getComputedStyle(a).fontSize), top: a.getBoundingClientRect().top, a: a.getBoundingClientRect(),
      chips: Math.max(...chips.map(c => c.getBoundingClientRect().bottom)), turned: getComputedStyle(document.getElementById('seat-panel')).transform}
  })
  expect(link.font).toBeGreaterThanOrEqual(14)
  // (the panel faces Sam: compare in the panel's own frame, so only when it isn't turned)
  if (link.turned === 'none' || link.turned.startsWith('matrix(1, 0, 0, 1')) expect(link.top).toBeGreaterThanOrEqual(link.chips)
  await t.locator('#seat-panel-cmd .cmd-mine-add').click()
  await expect(t.locator('#seat-panel-cmd .cmd-cell.mine .cmd-cell-name')).toHaveText('Own')
})

test("two tables in one game: damage from the other table's seat shows in a seat's panel under its name, not as removed", async ({browser}) => {
  const a = await phone(browser, 'Ann')
  const code = await host(a)
  const ta = await phone(browser, 'Table A', {width: 844, height: 390}), tb = await phone(browser, 'Table B', {width: 844, height: 390})
  await table(ta, code)
  await table(tb, code)
  // One of table B's own seats, and Ann taking 3 from it (Ann's phone has a tile for every table's seats)
  let seatB
  await expect.poll(async () => (seatB = await tb.evaluate(async () => {
    const [p, s] = await Promise.all([import('/app/peers.js'), import('/app/sync.js')])
    const own = p.tableSeatsOf(s.selfUserId)[0]
    return own ? {id: own.id, name: own.name} : null
  })), {timeout: 8000}).not.toBeNull()
  await expect.poll(() => a.evaluate(async id => !!(await import('/app/store.js')).S.players[id], seatB.id), {timeout: 8000}).toBe(true)
  await a.evaluate(async id => (await import('/app/sync.js')).changeCmd(id, 0, 3), seatB.id)
  // On table A, Ann's panel: a cell with that seat's name and its 3, not greyed or "removed"
  const ann = ta.locator('#seats .seat', {has: ta.locator('.seat-name', {hasText: 'Ann'})})
  await expect(ann.locator('.cmd-map')).toHaveCount(1, {timeout: 8000})
  await ann.locator('.cmd-map-slot').click()
  const cell = ta.locator('#seat-panel-cmd .cmd-cell', {has: ta.locator('.cmd-cell-name', {hasText: seatB.name})})
    .filter({has: ta.locator('.cmd-chip-val', {hasText: '3'})})
  await expect(cell).toHaveCount(1)
  await expect(cell).not.toHaveClass(/\bgone\b/)
  await expect(ta.locator('#seat-panel-cmd .cmd-cell-name', {hasText: 'removed'})).toHaveCount(0)
})

test('a phone set to join as the table display is one again after a game link sent it to join as a player', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  const code = await host(a)
  const t = await phone(browser, '', {width: 844, height: 390}) // (no name yet)
  await t.goto('/?testroom')
  await t.locator('#join-table').click() // (remembered)
  // A game link, opened with no name yet: the link's page, joining as a player, the toggle hidden
  await t.goto(`/?testroom#${code}`)
  await t.reload()
  await expect(t.locator('#join-title')).toHaveText(`Join game ${shown(code)}`)
  await expect(t.locator('#join-as')).toBeHidden()
  await expect(t.locator('#join')).toHaveText('Join')
  // "Start a new game instead": the home page as this phone has it, Table display again
  await t.locator('#show-new').click()
  await t.locator('#join-toggle').click()
  await expect(t.locator('#join-table')).toHaveClass(/\bon\b/)
  await expect(t.locator('#join')).toHaveText('Join as table display')
  await t.locator('#code').fill(code)
  await expect(t.locator('#table')).toBeVisible()
})

test("a removed player's commander damage, which still counts, shows greyed on the phone and in the table's panel, and can be changed", async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await newTable(t)
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  await join(a, code)
  await join(b, code)
  // Ann takes 3 from Ben, then Ben is removed
  await showCmd(a)
  const fromBen = a.locator('#me-cmdbox .cmd-cell', {hasText: 'Ben'}).locator('.cmd-chip')
  await tapHalf(fromBen, 'right', 3)
  await expect(fromBen.locator('.cmd-chip-val')).toHaveText('3')
  const benId = await b.evaluate(async () => (await import('/app/sync.js')).selfUserId)
  await a.evaluate(async id => (await import('/app/sync.js')).removePlayer(id), benId)
  await expect(t.locator('#seats .seat-name', {hasText: 'Ben'})).toHaveCount(0, {timeout: 8000})
  // Ann's phone: still the 3, greyed, under Ben's name as the Log had it
  const gone = a.locator('#me-cmdbox .cmd-cell.gone')
  await expect(gone.locator('.cmd-cell-name')).toHaveText('Ben · removed', {timeout: 8000})
  await expect(gone.locator('.cmd-chip-val')).toHaveText('3')
  // The table: a map for Ann's seat (it has damage), and a row for it in her panel
  const ann = t.locator('#seats .seat', {has: t.locator('.seat-name', {hasText: 'Ann'})})
  await expect(ann.locator('.cmd-map')).toHaveCount(1)
  await ann.locator('.cmd-map-slot').click()
  const row = t.locator('#seat-panel-cmd .cmd-cell.gone')
  await expect(row.locator('.cmd-cell-name')).toHaveText('Ben · removed')
  await expect(row.locator('.cmd-chip-val')).toHaveText('3')
  // Taken back to 0 on Ann's phone: it goes
  await tapHalf(gone.locator('.cmd-chip'), 'left', 3)
  await expect(a.locator('#me-cmdbox .cmd-cell.gone')).toHaveCount(0, {timeout: 8000})
  await expect(t.locator('#seat-panel-cmd .cmd-cell.gone')).toHaveCount(0, {timeout: 8000})
})

test('opponent cards go clockwise round the table from me, the same on every phone', async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  const p = await phone(browser, 'Pat'), l = await phone(browser, 'Lou')
  const code = await newTable(t)
  await join(p, code)
  await join(l, code)
  await expect(t.locator('#seats .seat-name', {hasText: 'Lou'})).toBeVisible()
  await t.locator('#t-seats').click()
  await t.locator('#t-seat-plus').click() // 5 places: an odd layout too
  await expect(t.locator('#seats .seat-name')).toHaveCount(5)
  // Clockwise as the table screen shows it (screen y grows downwards)
  const clockwise = await t.locator('#seats .seat').evaluateAll(els => {
    const box = document.getElementById('seats').getBoundingClientRect()
    const cx = box.left + box.width / 2, cy = box.top + box.height / 2
    return els.map(e => { const r = e.getBoundingClientRect(); return {name: e.querySelector('.seat-name').textContent, a: Math.atan2(r.top + r.height / 2 - cy, r.left + r.width / 2 - cx)} })
      .sort((x, y) => x.a - y.a).map(x => x.name)
  })
  const from = name => { const k = clockwise.indexOf(name); return [...clockwise.slice(k + 1), ...clockwise.slice(0, k)] }
  const cards = pg => pg.locator('#others .other .n')
  await expect(cards(p)).toHaveText(from('Pat'), {timeout: 8000})
  await expect(cards(l)).toHaveText(from('Lou'), {timeout: 8000})
})

test('opponent cards share their rows out: never one card on a row of its own', async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390}), p = await phone(browser, 'Pat')
  const code = await newTable(t)
  await join(p, code)
  await expect(p.locator('#others .other')).toHaveCount(3)
  // Cards per row, top to bottom (cards are redrawn on updates: read them in one go)
  const rows = () => p.locator('#others .other').evaluateAll(els => {
    const tops = new Map()
    for (const e of els) { const y = Math.round(e.getBoundingClientRect().top); tops.set(y, (tops.get(y) ?? 0) + 1) }
    return [...tops.entries()].sort((a, b) => a[0] - b[0]).map(x => x[1])
  })
  expect(await rows()).toEqual([3])
  await t.locator('#t-seats').click()
  const want = {4: [2, 2], 5: [3, 2], 6: [3, 3], 7: [3, 2, 2]}
  for (let others = 4; others <= 7; others++) {
    await t.locator('#t-seat-plus').click()
    await expect(p.locator('#others .other')).toHaveCount(others, {timeout: 8000})
    await expect.poll(rows).toEqual(want[others])
  }
})

test("a phone next to a table sees its seats: status, opponent cards and commander damage tiles", async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390}), p = await phone(browser, 'Pat')
  const code = await newTable(t)
  await join(p, code)
  await expect(t.locator('#seats .seat-name', {hasText: 'Pat'})).toBeVisible()
  await expect(p.locator('#status-dot')).toHaveClass(/live/)
  await expect(p.locator('#game .bar')).not.toContainText(/waiting|connection/i)
  // The table's seats are opponents like any phone: a card each, and a tap changes the seat's life on the table
  await expect(p.locator('#others .empty')).toHaveCount(0)
  // (Pat took Seat 1's place)
  // (clockwise from Pat, top left of the 2×2: top right, bottom right, bottom left)
  await expect(p.locator('#others .other .n')).toHaveText(['Seat 2', 'Seat 4', 'Seat 3'])
  await expect(card(p, 'Seat 2')).not.toHaveClass(/offline/)
  const onTable = t.locator('#seats .seat', {has: t.locator('.seat-name', {hasText: 'Seat 2'})}).locator('.seat-life')
  await tapHalf(card(p, 'Seat 2'), 'right', 2)
  await expect(card(p, 'Seat 2').locator('.l')).toHaveText('42')
  await expect(onTable).toHaveText('42')
  await tapHalf(card(p, 'Seat 2'), 'left', 2)
  await expect(onTable).toHaveText('40')
  // Pat can record damage from a seat without a phone on his own phone
  await showCmd(p)
  const tiles = p.locator('#me-cmdbox .cmd-chip')
  await expect(tiles).toHaveCount(3, {timeout: 8000})
  await tapHalf(tiles.first(), 'right', 2)
  await expect(tiles.first().locator('.cmd-chip-val')).toHaveText('2')
  await expect(myLife(p)).toHaveText('38')
  // Damage the table records for a seat shows on Pat's tile for that seat
  const patSeat = t.locator('#seats .seat', {has: t.locator('.seat-name', {hasText: 'Pat'})})
  await patSeat.locator('.cmd-map-slot').click()
  const chip = t.locator('#seat-panel-cmd .cmd-chip').last()
  const seatName = await chip.getAttribute('data-name')
  // The panel may be turned (a seat facing away on a phone table) or not (on a computer, every
  // seat faces the same way): tap the side that adds
  await tapHalf(chip, 'right', 3)
  if (await chip.locator('.cmd-chip-val').textContent() === '0') await tapHalf(chip, 'left', 3)
  const tile = p.locator('#me-cmdbox .cmd-cell', {has: p.locator('.cmd-cell-name', {hasText: seatName})}).locator('.cmd-chip-val')
  await expect(tile).toHaveText('3', {timeout: 8000})
  await expect(myLife(p)).toHaveText('35')
})

// A table opening another game's link stops without leaving, like a phone: its seats stay in the
// first game, with their totals, and going back to its link picks up where it was
test("a table that opens another game's link keeps its seats in the first game", async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390}), p = await phone(browser, 'Pat'), q = await phone(browser, 'Quin')
  const codeA = await newTable(t)
  await join(p, codeA)
  await showCmd(p)
  const tiles = p.locator('#me-cmdbox .cmd-chip')
  await expect(tiles).toHaveCount(3, {timeout: 8000})
  const seatsA = await t.locator('#seats .seat').count()
  const codeB = await host(q)
  await t.evaluate(code => { location.hash = code }, codeB)
  await answer(t)
  await expect(t.locator('#t-code')).toHaveAttribute('data-code', codeB)
  await wait(p, 2000)
  await expect(tiles).toHaveCount(3)
  await t.evaluate(code => { location.hash = code }, codeA)
  await answer(t)
  await expect(t.locator('#t-code')).toHaveAttribute('data-code', codeA)
  await expect(t.locator('#seats .seat-name', {hasText: 'Pat'})).toBeVisible()
  await expect(t.locator('#seats .seat')).toHaveCount(seatsA)
  await expect(tiles).toHaveCount(3)
})

test('a player whose id starts with "L" is a player on the table, not a seat', async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390}), p = await phone(browser, 'Lou')
  const code = await newTable(t)
  await p.goto(`/?testroom&uid=Lou7abcdefghijklmnopqr#${code}`)
  await expect(p.locator('#game')).toBeVisible()
  await expect(t.locator('#seats .seat-name', {hasText: 'Lou'})).toBeVisible()
  await wait(t, 1500)
  await expect(t.locator('#seats .seat-name', {hasText: 'Lou'})).toBeVisible()
})

test('the connection page lists who is connected, and keeps it current', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a)
  await join(b, code)
  await table(t, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await a.locator('#share').click()
  const who = a.locator('#share-who .who')
  await expect(who).toHaveCount(3)
  await expect(who.nth(0)).toHaveText(/Ann.*You/)
  await expect(a.locator('#share-who')).toContainText('Ben')
  await expect(a.locator('#share-who')).toContainText('Table')
  await expect(who.filter({hasText: 'Ben'})).toContainText('Connected')
  await expect(who.filter({hasText: 'Ben'}).getByRole('button', {name: 'Remove Ben'})).toBeVisible() // connected players can be removed too
  await expect(who.nth(0).getByRole('button')).toHaveCount(0) // but not me
  // Ben's phone goes: the list says so while it's open, and offers to remove him
  await b.context().close()
  await expect(who.filter({hasText: 'Ben'})).toContainText('Asleep or gone', {timeout: 8000})
  await expect(who.filter({hasText: 'Ben'}).getByRole('button', {name: 'Remove Ben'})).toBeVisible()
  // The table's sheet lists itself and Ann
  await t.locator('#t-share').click()
  await expect(t.locator('#share-who .who').nth(0)).toHaveText(/This table/)
  await expect(t.locator('#share-who')).toContainText('Ann')
})

// A table's seats are players too: a 1v1 game a table joins with its seats isn't a duel any more,
// so the phone shows their cards instead of "Waiting for opponent…"
test("a 1v1 game that a table joins with its seats shows the seats, not an empty duel", async ({browser}) => {
  const p = await phone(browser, 'Pat'), t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(p, {mode: '1v1'})
  await expect(p.locator('#duel')).toBeVisible()
  await table(t, code)
  await expect(p.locator('#duel')).toBeHidden({timeout: 8000})
  await expect(p.locator('#others')).toBeVisible()
})

// The table phone is shared: one player holding their seat for −5s doesn't stop another tapping
// their own seat at the same moment
test('two people can tap or hold their own seats on the table at once', async ({browser}) => {
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  await newTable(t)
  const holder = t.locator('#seats .seat').nth(2), tapper = t.locator('#seats .seat').nth(3) // bottom row
  await expect(holder.locator('.seat-life')).toHaveText('40')
  await expect(tapper.locator('.seat-life')).toHaveText('40')
  await t.evaluate(async () => {
    const at = (i, type, pointerId) => {
      const el = document.querySelectorAll('#seats .seat')[i].querySelector('.seat-life')
      const r = document.querySelectorAll('#seats .seat')[i].getBoundingClientRect()
      el.dispatchEvent(new PointerEvent(type, {bubbles: true, cancelable: true, pointerId, isPrimary: pointerId === 1, clientX: r.left + 8, clientY: r.top + r.height / 2}))
    }
    const pause = n => new Promise(r => setTimeout(r, n))
    at(2, 'pointerdown', 1) // holding seat 3
    await pause(100)
    at(3, 'pointerdown', 2) // a quick tap on seat 4 meanwhile
    await pause(50)
    at(3, 'pointerup', 2)
    await pause(900)
    at(2, 'pointerup', 1)
  })
  await expect(tapper.locator('.seat-life')).toHaveText('39')
  await expect(holder.locator('.seat-life')).not.toHaveText(/^(40|39)$/)
})

// A table joining a 1v1 game that already has its two players adds no seats of its own: they'd
// count as more players and end the ledger on both phones
test('a table joining a 1v1 game of two phones keeps it a 1v1', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Bob')
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a, {mode: '1v1'})
  await join(b, code)
  await expect(a.locator('#duel')).toBeVisible()
  await expect(b.locator('#duel')).toBeVisible()
  await table(t, code)
  await expect(t.locator('#seats .seat-name', {hasText: 'Ann'})).toBeVisible()
  await expect(t.locator('#seats .seat-name', {hasText: 'Bob'})).toBeVisible()
  await wait(t, 2000)
  await expect(t.locator('#seats .seat')).toHaveCount(2)
  await expect(a.locator('#duel')).toBeVisible()
  await expect(b.locator('#duel')).toBeVisible()
  await expect(a.locator('#duel-opp-name')).toHaveText('Bob')
})

test('a die spins through the same numbers on every phone before the result', async ({browser}) => {
  // Each phone notes every number the die shows
  const watch = () => addEventListener('DOMContentLoaded', () => {
    window.__spin = []
    new MutationObserver(() => { const t = document.querySelector('#roll-v').textContent; if (t !== '…') window.__spin.push(t) })
      .observe(document.querySelector('#roll-v'), {childList: true, characterData: true, subtree: true})
  })
  const a = await phone(browser, 'Ann', {init: watch}), b = await phone(browser, 'Ben', {init: watch})
  const code = await host(a)
  // At real speed, so the spin lasts long enough to show several numbers
  await a.goto(`/?testroom&speed=1#${code}`)
  await b.goto(`/?testroom&speed=1#${code}`)
  await expect(card(a, 'Ben')).toBeVisible()
  await expect(card(b, 'Ann')).toBeVisible()
  for (const sides of ['20', '6']) {
    await a.evaluate(() => { window.__spin = [] })
    await b.evaluate(() => { window.__spin = [] })
    await a.locator('#rng-open').click()
    await a.locator(`#rng-dice [data-sides="${sides}"]`).click()
    for (const p of [a, b]) await expect(p.locator('#roll-show.done')).toBeVisible()
    const [sa, sb] = [await a.evaluate(() => window.__spin), await b.evaluate(() => window.__spin)]
    expect(sa.length).toBeGreaterThan(4)
    // The same numbers in the same order (a phone that heard later may have shown fewer of them)
    const n = Math.min(sa.length, sb.length) - 1
    expect(sb.slice(0, n)).toEqual(sa.slice(0, n))
    expect(sa.at(-1)).toBe(sb.at(-1)) // and the same result
    for (const p of [a, b]) await p.locator('#roll-show').click()
  }
})

test('dice from the Menu: the sheet stays open with the result in it, each roll spins faster; from the header it closes', async ({browser}) => {
  // Each phone notes when the die starts and stops spinning
  const watch = () => addEventListener('DOMContentLoaded', () => {
    window.__t = []
    new MutationObserver(() => window.__t.push([performance.now(), document.querySelector('#roll-show').classList.contains('done')]))
      .observe(document.querySelector('#roll-show'), {attributes: true, attributeFilter: ['class']})
  })
  const a = await phone(browser, 'Ann', {init: watch}), b = await phone(browser, 'Ben')
  const code = await host(a)
  // Real speed: the spin's length is what's checked (and Ben's overlay stays long enough to see)
  await a.goto(`/?testroom&speed=1#${code}`)
  await b.goto(`/?testroom&speed=1#${code}`)
  await expect(card(a, 'Ben')).toBeVisible()
  const dones = () => a.evaluate(() => window.__t.filter(x => x[1]).length)
  await a.locator('#menu').click()
  await a.locator('#menu-first').click()
  for (let i = 0; i < 3; i++) {
    const before = await dones()
    await a.locator('#rng-dice [data-sides="20"]').click()
    await expect.poll(dones).toBeGreaterThan(before)
    await expect(a.locator('#rng-sheet')).toBeVisible()
    await expect(a.locator('#rng-sheet #roll-show')).toBeVisible()
    await expect(a.locator('#rng-sheet #roll-what')).toHaveText('d20')
  }
  // Ben sees it over his screen as before
  await expect(b.locator('#roll-show')).toBeVisible()
  expect(await b.locator('#roll-show').evaluate(e => getComputedStyle(e).position)).toBe('fixed')
  const spins = await a.evaluate(() => { const s = []; let at = null; for (const [t, done] of window.__t) { if (!done) at = t; else if (at != null) { s.push(t - at); at = null } } return s })
  expect(spins).toHaveLength(3)
  expect(spins[1]).toBeLessThan(spins[0] - 80)
  expect(spins[2]).toBeLessThan(spins[1] - 50)
  // Closed, the box goes back; from the header's die, a roll closes the sheet and covers the screen
  await a.locator('#rng-sheet .sheet-x').click()
  await expect(a.locator('#roll-show')).toBeHidden()
  await a.locator('#rng-open').click()
  await a.locator('#rng-dice [data-sides="6"]').click()
  await expect(a.locator('#rng-sheet')).toBeHidden()
  await expect(a.locator('#roll-show')).toBeVisible()
  await expect(a.locator('#roll-what')).toHaveText('d6')
  expect(await a.locator('#roll-show').evaluate(e => getComputedStyle(e).position)).toBe('fixed')
})

test('coin flips in a row from the Menu: every phone stops at the same moment as the one flipping', async ({browser}) => {
  // Each phone notes (by the shared wall clock) when its coin lands
  const watch = () => addEventListener('DOMContentLoaded', () => {
    window.__done = []
    const box = document.querySelector('#roll-show')
    let was = false
    new MutationObserver(() => {
      const done = box.classList.contains('done')
      if (done && !was) window.__done.push(Date.now())
      was = done
    }).observe(box, {attributes: true, attributeFilter: ['class']})
  })
  const a = await phone(browser, 'Ann', {init: watch}), b = await phone(browser, 'Ben', {init: watch})
  const code = await host(a)
  // Real speed: the spin's length is what's checked
  await a.goto(`/?testroom&speed=1#${code}`)
  await b.goto(`/?testroom&speed=1#${code}`)
  await expect(card(a, 'Ben')).toBeVisible()
  await expect(card(b, 'Ann')).toBeVisible()
  await a.locator('#menu').click()
  await a.locator('#menu-first').click()
  const landed = p => p.evaluate(() => window.__done)
  for (let i = 1; i <= 4; i++) {
    await a.locator('#rng-dice [data-sides="2"]').click()
    await expect.poll(async () => (await landed(a)).length).toBe(i)
    await expect.poll(async () => (await landed(b)).length).toBe(i)
  }
  const [ta, tb] = [await landed(a), await landed(b)]
  // By the fourth flip Ann's coin spins about a third as long as the first; Ben's lands with hers
  for (let i = 0; i < 4; i++) expect(Math.abs(ta[i] - tb[i]), `flip ${i + 1}`).toBeLessThan(120)
})

test('the code box joins by itself once the code is complete, takes a pasted game link, and joins as whichever the Player | Table display toggle says', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben'), c = await phone(browser, 'Cat')
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a)
  // Typed one key at a time: nothing happens until the last one
  await b.goto('/?testroom')
  // No Join button until there's a whole code to join
  await expect(b.locator('#join')).toBeHidden()
  await b.locator('#code').pressSequentially(code.slice(0, 5).toLowerCase())
  await expect(b.locator('#code')).toHaveValue(shown(code).slice(0, 6))
  await expect(b.locator('#lobby')).toBeVisible()
  await expect(b.locator('#join')).toBeHidden()
  await b.locator('#code').press(code[5])
  await expect(b.locator('#game')).toBeVisible()
  await expect(card(a, 'Ben')).toBeVisible()
  // A game link pasted in
  await c.goto('/?testroom')
  await c.locator('#code').fill(`https://example.app/?x=1#${code}`)
  await expect(c.locator('#game')).toBeVisible()
  await expect(card(a, 'Cat')).toBeVisible()
  // Player is chosen to begin with
  await t.goto('/?testroom')
  await expect(t.locator('#join-player')).toHaveAttribute('aria-checked', 'true')
  await expect(t.locator('#join-table')).toHaveAttribute('aria-checked', 'false')
  // Table display, with no code yet: the code box is ready, and the code then joins as the table
  await t.locator('#join-table').click()
  await expect(t.locator('#join-table')).toHaveClass(/\bon\b/)
  await expect(t.locator('#join-player')).not.toHaveClass(/\bon\b/)
  await expect(t.locator('#join')).toHaveText('Join as table display')
  await expect(t.locator('#code')).toBeFocused()
  await t.locator('#code').pressSequentially(code)
  await expect(t.locator('#table')).toBeVisible()
  // The phone remembers it's a table phone
  const t2 = await t.context().newPage()
  await t2.goto('/?testroom')
  await expect(t2.locator('#join-table')).toHaveAttribute('aria-checked', 'true')
  await t2.close()
  // Switching back to Player joins as a player
  const d = await phone(browser, 'Dot')
  await d.goto('/?testroom')
  await d.locator('#join-table').click()
  await d.locator('#join-player').click()
  await expect(d.locator('#join')).toHaveText('Join')
  await d.locator('#code').fill(code)
  await expect(d.locator('#game')).toBeVisible()
  await expect(card(a, 'Dot')).toBeVisible()
})

test('the table shows the whole code, and a join QR in the middle until the game starts', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  const t = await phone(browser, 'Table', {width: 844, height: 390})
  const code = await host(a)
  await table(t, code)
  await expect(t.locator('#t-code')).toHaveText(shown(code))
  const qr = t.locator('#t-qr')
  await expect(qr).toBeVisible()
  await expect(qr).toHaveAttribute('data-url', new RegExp(`#${code}$`))
  await expect(qr).toContainText(shown(code))
  // The whole link under the code, inside the picture (nothing around it spreads its letters)
  const link = await qr.locator('svg').evaluate(svg => {
    const s = svg.getBoundingClientRect(), r = svg.querySelectorAll('text')[1].getBoundingClientRect()
    return {text: svg.querySelectorAll('text')[1].textContent, inside: r.left >= s.left - .5 && r.right <= s.right + .5}
  })
  expect(link).toEqual({text: await qr.getAttribute('data-url'), inside: true})
  // In the middle of the seats
  const q = await qr.boundingBox(), s = await t.locator('#seats').boundingBox()
  expect(Math.abs(q.x + q.width / 2 - (s.x + s.width / 2))).toBeLessThan(4)
  expect(Math.abs(q.y + q.height / 2 - (s.y + s.height / 2))).toBeLessThan(8)
  // Taps go through it to the seats: near each of its corners (over a seat each; in from the
  // rounded corner, on the QR itself) a tap lands on the seat under it, not on the QR
  const corners = [[q.x + 20, q.y + 20], [q.x + q.width - 20, q.y + 20], [q.x + 20, q.y + q.height - 20], [q.x + q.width - 20, q.y + q.height - 20]]
  const hits = await t.evaluate(pts => pts.map(([x, y]) => {
    const el = document.elementFromPoint(x, y)
    return {seat: !!el?.closest('#seats .seat'), qr: !!el?.closest('#t-qr')}
  }), corners)
  expect(hits).toEqual(corners.map(() => ({seat: true, qr: false})))
  // Not while arranging seats
  await t.locator('#t-seats').click()
  await expect(qr).toHaveCount(0)
  await t.locator('#t-seats').click()
  await expect(qr).toBeVisible()
  // The first life change starts the game: gone, on the table and after it reloads
  await tapHalf(a.locator('#tap-minus'), 'left')
  await expect(t.locator('.seat-life').first()).toHaveText('19')
  await expect(qr).toHaveCount(0)
  await t.reload()
  await expect(t.locator('#table')).toBeVisible()
  await expect(t.locator('.seat-life').first()).toHaveText('19')
  await expect(qr).toHaveCount(0)
  // A reset is a new game: back until the next change
  await openReset(a)
  await a.locator('#reset').click()
  await expect(t.locator('.seat-life').first()).toHaveText('20')
  await expect(qr).toBeVisible()
})

test('a roll made while another phone has a sheet open shows over that sheet, and stays when it closes', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  // Real speed: the result stays over the screen long enough to look at
  await a.goto(`/?testroom&speed=1#${code}`)
  await b.goto(`/?testroom&speed=1#${code}`)
  await expect(card(a, 'Ben')).toBeVisible()
  await expect(card(b, 'Ann')).toBeVisible()
  await b.evaluate(() => document.querySelector('#hist-sheet').showModal()) // Ben reads the Log
  await a.locator('#rng-open').click()
  await a.locator('#rng-dice [data-sides="20"]').click()
  await expect(b.locator('#roll-show')).toBeVisible()
  // On top, and the one a tap there reaches (not the Log under it)
  const onTop = () => b.evaluate(() => {
    const r = document.querySelector('#roll-show').getBoundingClientRect()
    return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('#roll-show')
  })
  expect(await onTop()).toBe(true)
  await b.evaluate(() => document.querySelector('#hist-sheet').close())
  await expect(b.locator('#roll-show')).toBeVisible()
  expect(await onTop()).toBe(true)
})
