import {test, expect} from '@playwright/test'
import {phone, host, join, myLife, card, tapHalf, hold, openMenu, closeSheet, wait, newLogLine, showCmd, openReset} from './helpers.mjs'

test('host start life reaches the players who join', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a, {life: 40})
  await join(b, code)
  await expect(myLife(b)).toHaveText('40')
  await expect(card(b, 'Ann').locator('.l')).toHaveText('40')
  await expect(card(a, 'Ben').locator('.l')).toHaveText('40')
})

test('own life: tap −/+ and hold for ±5', async ({browser}) => {
  const a = await phone(browser, 'Ann')
  await host(a)
  await tapHalf(a.locator('#tap-minus'), 'left', 3)
  await expect(myLife(a)).toHaveText('17')
  await tapHalf(a.locator('#tap-plus'), 'right', 1)
  await expect(myLife(a)).toHaveText('18')
  await hold(a, a.locator('#tap-minus'), 'left', 700)
  await expect(myLife(a)).toHaveText('13')
})

test('tapping an opponent changes their life through their phone, once even if a reply is lost', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await tapHalf(card(a, 'Ben'), 'left', 2)
  await expect(myLife(b)).toHaveText('18')
  // Ben's phone applies the next change but its reply never arrives: Ann's phone resends it
  await b.evaluate(() => { window.__dropReplies = 1 })
  await tapHalf(card(a, 'Ben'), 'left', 1)
  await expect(myLife(b)).toHaveText('17')
  await wait(a, 7000) // timeout + retry
  await expect(myLife(b)).toHaveText('17') // not 16: the resend is recognised and not applied twice
  await expect(card(a, 'Ben').locator('.l')).toHaveText('17')
})

test('changes for a sleeping player arrive when they wake, and are dropped by a reset', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  await b.evaluate(() => { window.__offline = true })
  await expect(card(a, 'Ben')).toHaveClass(/offline/, {timeout: 6000})
  await tapHalf(card(a, 'Ben'), 'left', 3)
  await expect(myLife(b)).toHaveText('20')
  await b.evaluate(() => { window.__offline = false })
  await expect(myLife(b)).toHaveText('17', {timeout: 10000})
  // Queue another change while asleep, then reset: it must not land in the new game
  await b.evaluate(() => { window.__offline = true })
  await expect(card(a, 'Ben')).toHaveClass(/offline/, {timeout: 6000})
  await tapHalf(card(a, 'Ben'), 'left', 2)
  await openReset(a)
  await a.locator('#reset').click()
  await b.evaluate(() => { window.__offline = false })
  await expect(myLife(b)).toHaveText('20', {timeout: 10000})
  await wait(b, 4000)
  await expect(myLife(b)).toHaveText('20')
})

test('reset asks first; Log revert and undoing a reset work for everyone', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await tapHalf(a.locator('#tap-minus'), 'left', 3) // Ann 17
  await newLogLine(b)
  await tapHalf(b.locator('#tap-minus'), 'left', 5) // Ben 15
  await newLogLine(b)
  await tapHalf(a.locator('#tap-minus'), 'left', 4) // Ann 13
  // Revert to just after Ann's first change: Ann 17, Ben 20
  await a.locator('#hist-open').click()
  await a.locator('#hist-list .hist-row', {hasText: 'Ann −3'}).click()
  await a.locator('#revert-go').click()
  await expect(myLife(a)).toHaveText('17')
  await expect(myLife(b)).toHaveText('20')
  // Reset needs a confirmation
  await openReset(a)
  await expect(a.locator('#reset-sheet')).toBeVisible()
  await a.locator('#reset-cancel').click()
  await expect(myLife(a)).toHaveText('17')
  await tapHalf(b.locator('#tap-minus'), 'left', 2) // Ben 18
  await newLogLine(b)
  await openReset(a)
  await a.locator('#reset').click()
  await expect(myLife(a)).toHaveText('20')
  await expect(myLife(b)).toHaveText('20')
  // Undo the reset from the Log
  await a.locator('#hist-open').click()
  await a.locator('#hist-list .hist-row.prev', {hasText: 'Ben −2'}).click()
  await expect(a.locator('#revert-go')).toHaveText('Restore')
  await a.locator('#revert-go').click()
  await expect(myLife(a)).toHaveText('17')
  await expect(myLife(b)).toHaveText('18')
})

test('the commander damage card keeps its height switching Taken and Dealt, whoever plays partners', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben'), c = await phone(browser, 'Cat')
  const code = await host(a, {life: 40})
  await join(b, code)
  await join(c, code)
  const partners = async (p, n) => {
    await openMenu(p)
    await p.locator('#menu-look').click()
    await p.locator(`#partners-look [data-n="${n}"]`).click()
    await closeSheet(p, 'look-sheet')
  }
  const height = async view => {
    await showCmd(a, view)
    await expect(a.locator(view === 'taken' ? '#me-cmdbox' : '#dealt-grid')).toBeVisible()
    return a.locator('#dealt').evaluate(el => el.getBoundingClientRect().height)
  }
  // Ben plays partners: two counters for him on Taken, one row on Dealt (Ann has one commander)
  await partners(b, 2)
  await expect(a.locator('#me-cmdbox .cmd-cell', {hasText: 'Ben'}).locator('.cmd-chip')).toHaveCount(2)
  const taken = await height('taken')
  expect(await height('dealt')).toBe(taken)
  expect(await height('taken')).toBe(taken)
  // Ann plays partners too, then only Ann: two counters per opponent on Dealt
  await partners(b, 1)
  await partners(a, 2)
  await expect(a.locator('#me-cmdbox .cmd-cell', {hasText: 'Ben'}).locator('.cmd-chip')).toHaveCount(1)
  await expect(a.locator('#dealt-grid .cmd-cell', {hasText: 'Cat'}).locator('.cmd-chip')).toHaveCount(2)
  const dealt = await height('dealt')
  expect(await height('taken')).toBe(dealt)
  // … and the Dealt counters still take taps
  await showCmd(a, 'dealt')
  await tapHalf(a.locator('#dealt-grid .cmd-cell', {hasText: 'Cat'}).locator('.cmd-chip').first(), 'right', 2)
  await expect(c.locator('#me-cmdbox .cmd-cell', {hasText: 'Ann'}).locator('.cmd-chip-val').first()).toHaveText('2')
})

test('commander damage taken and dealt, partners, lethal at 21', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a, {life: 40})
  await join(b, code)
  // Ben plays partners
  await openMenu(b)
  await b.locator('#menu-look').click()
  await b.locator('#partners-look [data-n="2"]').click()
  await closeSheet(b, 'look-sheet')
  // Taken: Ann records 3 from Ben's partner A, which also comes off her life
  await showCmd(a)
  const benCell = a.locator('#me-cmdbox .cmd-cell', {hasText: 'Ben'})
  await expect(benCell.locator('.cmd-chip')).toHaveCount(2)
  await expect(benCell.locator('.cmd-chip-lbl').first()).toHaveText('A')
  await tapHalf(benCell.locator('.cmd-chip').first(), 'right', 3)
  await expect(myLife(a)).toHaveText('37')
  // Dealt: Ann's commander hits Ben for 21, from the same card switched to Dealt
  await showCmd(a, 'dealt')
  await expect(a.locator('#me-cmdbox')).toBeHidden() // one view at a time
  const dealt = a.locator('#dealt-grid .cmd-cell', {hasText: 'Ben'}).locator('.cmd-chip').first()
  await hold(a, dealt, 'right', 400 + 350 * 4 - 100) // 5 + 5 + 5 + 5 by holding
  await tapHalf(dealt, 'right', 1)
  await expect(myLife(b)).toHaveText('19', {timeout: 10000})
  await expect(b.locator('#me')).toHaveClass(/dead/)
})

test('commander damage from my own commander: a small link adds a Mine tile, which counts and stays', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a, {life: 40})
  await join(b, code)
  await showCmd(a)
  const box = a.locator('#me-cmdbox')
  await expect(box.locator('.cmd-cell')).toHaveCount(1) // only Ben's until it's wanted
  // A link under the tiles, on the right: one short line, below them, not over them
  const add = box.locator('.cmd-mine-add')
  await expect(add).toBeVisible()
  const r = await add.boundingBox(), tile = await box.locator('.cmd-cell').first().boundingBox()
  expect(r.height).toBeLessThanOrEqual(16)
  expect(r.y).toBeGreaterThanOrEqual(tile.y + tile.height)
  expect(r.x + r.width).toBeGreaterThan(tile.x + tile.width - 4) // (Ben's tile spans the row)
  // Not on Dealt
  await showCmd(a, 'dealt')
  await expect(add).toBeHidden()
  await showCmd(a)
  await add.click()
  await expect(add).toHaveCount(0)
  const mine = box.locator('.cmd-cell.mine')
  await expect(mine.locator('.cmd-cell-name')).toHaveText('Mine')
  await expect(a.locator('#cmd-hint')).toContainText('From any commander') // (no longer only "their commanders")
  await expect(box.locator('.cmd-cell')).toHaveCount(2)
  // Back to 0 with nothing taken, the tile stays until the page is reloaded
  await a.reload()
  await showCmd(a)
  await expect(box.locator('.cmd-cell.mine')).toHaveCount(0)
  await add.click()
  // 21 from my own commander (an opponent took it): off my life, and lethal
  await hold(a, mine.locator('.cmd-chip'), 'right', 400 + 350 * 4 - 100)
  await tapHalf(mine.locator('.cmd-chip'), 'right', 1)
  await expect(myLife(a)).toHaveText('19', {timeout: 10000})
  await expect(mine.locator('.cmd-chip')).toHaveClass(/lethal/)
  await expect(a.locator('#me')).toHaveClass(/dead/)
  // Ben sees it on Ann's card, and Ann keeps the tile after a reload now it's above 0
  await expect(card(b, 'Ann').locator('.l')).toHaveText('19')
  await a.reload()
  await showCmd(a)
  await expect(box.locator('.cmd-cell.mine .cmd-chip-val')).toHaveText('21')
  await expect(add).toHaveCount(0)
})

test("the Mine tile, added at 0, is for that game only: a reset starts without it", async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await showCmd(a)
  const box = a.locator('#me-cmdbox')
  await box.locator('.cmd-mine-add').click()
  await expect(box.locator('.cmd-cell.mine')).toHaveCount(1)
  await openReset(a)
  await a.locator('#reset').click()
  await expect(box.locator('.cmd-cell.mine')).toHaveCount(0, {timeout: 8000})
  await expect(box.locator('.cmd-mine-add')).toBeVisible()
})

test('with four or more opponents the Mine tile takes a row of its own: theirs stay under their cards', async ({browser}) => {
  const a = await phone(browser, 'Ann', {width: 412, height: 915})
  const code = await host(a)
  for (const n of ['Ben', 'Cat', 'Dan', 'Eve']) await join(await phone(browser, n), code)
  await expect(a.locator('#others .other')).toHaveCount(4, {timeout: 8000})
  await showCmd(a)
  const box = a.locator('#me-cmdbox')
  // Each opponent's tile under that opponent's card, before and after Mine is added
  const lined = () => a.evaluate(() => {
    const mid = el => { const r = el.getBoundingClientRect(); return r.left + r.width / 2 }
    const cards = [...document.querySelectorAll('#others .other')], cells = [...document.querySelectorAll('#me-cmdbox .cmd-cell:not(.mine)')]
    const tops = new Set(cells.map(c => Math.round(c.getBoundingClientRect().top)))
    const cardTops = new Set(cards.map(c => Math.round(c.getBoundingClientRect().top)))
    return cells.length === cards.length && tops.size === cardTops.size &&
      cells.every((c, k) => Math.abs(mid(c) - mid(cards[k])) < 8)
  })
  await expect.poll(lined).toBe(true)
  await box.locator('.cmd-mine-add').click()
  await expect(box.locator('.cmd-cell.mine')).toHaveCount(1)
  await expect.poll(lined).toBe(true)
  // Mine is under all of theirs
  const rows = await box.evaluate(b => {
    const top = el => el.getBoundingClientRect().top
    return {mine: top(b.querySelector('.cmd-cell.mine')), theirs: Math.max(...[...b.querySelectorAll('.cmd-cell:not(.mine)')].map(top))}
  })
  expect(rows.mine).toBeGreaterThan(rows.theirs)
})

test('poison hidden until used, lethal at 10; tax moves by 2', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(a.locator('#me-counters .ctr.poison')).toBeHidden()
  await a.locator('#poison-start').click()
  await expect(a.locator('#poison-v')).toHaveText('1')
  await expect(b.locator('#me-counters .ctr.poison')).toBeVisible()
  await expect(card(b, 'Ann').locator('.pz')).toHaveText('☠1')
  await tapHalf(a.locator('#me-counters .ctr.poison'), 'right', 9)
  await expect(a.locator('#me')).toHaveClass(/dead/)
  await tapHalf(a.locator('#ctr-tax0'), 'right', 2)
  await expect(a.locator('#tax0-v')).toHaveText('4')
  await tapHalf(a.locator('#ctr-tax0'), 'left', 3)
  await expect(a.locator('#tax0-v')).toHaveText('0')
})

test('switching to 1v1 mid-game changes everyone and hides commander damage and tax', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await expect(card(a, 'Ben')).toBeVisible()
  for (const p of [a, b]) { await showCmd(p); await expect(p.locator('#me-cmdbox')).toBeVisible() }
  await openMenu(a)
  await a.locator('#mode-menu [data-mode="1"]').click()
  await closeSheet(a, 'menu-sheet')
  for (const p of [a, b]) {
    await expect(p.locator('#duel')).toBeVisible()
    await expect(p.locator('#me-cmdbox')).toBeHidden()
    await expect(p.locator('#dealt')).toBeHidden()
    await expect(p.locator('#ctr-tax0')).toBeHidden()
  }
  await b.locator('#duel-opp-minus').click()
  await expect(a.locator('#duel-me-life')).toHaveText('19')
})

// A stand-in for the browser's push service: notifications allowed, and a made-up push address
const pushStub = () => {
  Object.defineProperty(Notification, 'permission', {get: () => 'granted'})
  PushManager.prototype.getSubscription = async () => null
  PushManager.prototype.subscribe = async () => { window.__pushed = true; return {endpoint: 'https://fcm.googleapis.com/fcm/send/test-ben'} }
}
test('break: a call-back is also pushed to the phone (so it hears of it locked), and nobody else sees where', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben', {init: pushStub})
  const code = await host(a)
  await join(b, code)
  const pushes = () => a.evaluate(c => fetch('/__demo/pushes?room=' + c, {method: 'POST'}).then(r => r.json()), code)
  await openMenu(b)
  await b.locator('#menu-break').click()
  await expect(b.locator('#me-break')).toBeVisible()
  // Ben's phone signed up, and its address reached the server
  await expect.poll(() => b.evaluate(() => !!window.__pushed)).toBe(true)
  await expect(b.locator('#status-dot')).not.toHaveClass(/sending/)
  await card(a, 'Ben').locator('.callback').click()
  await expect(b.locator('#me-break-sub')).toHaveText(/Ann called you back/)
  await expect.poll(pushes).toEqual(['https://fcm.googleapis.com/fcm/send/test-ben'])
  expect(await a.evaluate(() => JSON.stringify(localStorage))).not.toContain('fcm.googleapis')
})

test('break: one call back per break', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a)
  await join(b, code)
  await openMenu(b)
  await b.locator('#menu-break').click()
  await expect(b.locator('#me-break')).toBeVisible()
  const call = card(a, 'Ben').locator('.callback')
  await expect(call).toHaveText(/Call back/)
  await call.click()
  await expect(b.locator('#me-break-sub')).toHaveText(/Ann called you back/)
  await expect(call).toBeDisabled()
  await b.locator('#me-back').click()
  await expect(b.locator('#me-break')).toBeHidden()
})

test('Set life total in the Menu sets my life, for everyone, and refuses what is not a life', async ({browser}) => {
  const a = await phone(browser, 'Ann'), b = await phone(browser, 'Ben')
  const code = await host(a, {life: 40})
  await join(b, code)
  await openMenu(a)
  await a.locator('#menu-set-life').click()
  await expect(a.locator('#ask-title')).toHaveText('Set life total')
  await expect(a.locator('#ask-input')).toHaveValue('40')
  await a.locator('#ask-input').fill('12000')
  await a.locator('#ask-ok').click()
  await expect(a.locator('#ask-text')).toHaveText('Enter a whole number from −999 to 9999')
  await a.locator('#ask-input').fill('1200')
  await a.locator('#ask-ok').click()
  await expect(myLife(a)).toHaveText('1200')
  await expect(card(b, 'Ann').locator('.l')).toHaveText('1200')
  // and down again, as far below as it went up
  await openMenu(a)
  await a.locator('#menu-set-life').click()
  await a.locator('#ask-input').fill('-5')
  await a.locator('#ask-ok').click()
  await expect(myLife(a)).toHaveText('-5')
  await expect(card(b, 'Ann').locator('.l')).toHaveText('-5')
})

test('Set life total: an iPhone (whose number keypad has no minus) gets a ± button; other phones do not', async ({browser}) => {
  const iphone = () => Object.defineProperty(navigator, 'userAgent', {get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'})
  const a = await phone(browser, 'Ann', {init: iphone}), b = await phone(browser, 'Ben')
  const code = await host(a, {life: 40})
  await join(b, code)
  await openMenu(b)
  await b.locator('#menu-set-life').click()
  await expect(b.locator('#ask-input')).toBeVisible()
  await expect(b.locator('#ask-sign')).toBeHidden()
  await b.locator('#ask-cancel').click()
  await openMenu(a)
  await a.locator('#menu-set-life').click()
  await a.locator('#ask-input').fill('5')
  await a.locator('#ask-sign').click()
  await expect(a.locator('#ask-input')).toHaveValue('-5')
  await expect(a.locator('#ask-input')).toBeFocused()
  await a.locator('#ask-ok').click()
  await expect(myLife(a)).toHaveText('-5')
  await expect(card(b, 'Ann').locator('.l')).toHaveText('-5')
  // A question without a number box shows neither
  await openReset(a)
  await expect(a.locator('#ask-sign')).toBeHidden()
})
