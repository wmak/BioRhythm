import {checkLayout, host, isIPhone, join, expect, test} from './layout.mjs'
import {card, closeSheet, myLife, showCmd, tapHalf} from '../tests/helpers.mjs'

// Two phones in a game: Ann on the run's device, Ben on an Android phone, with partners. Ann goes through every screen of the game: opponents,
// commander damage, the Menu and each thing in it, the Log, dice, and Reset.
test('game flow: every screen and sheet', async ({phone}) => {
  const a = await phone('Ann')
  const b = await phone('Ben', {color: '#f6b3c8', device: 'Pixel 7'}) // always an Android phone
  const code = await host(a, {life: 40})
  await join(b, code)
  // Ben picks partners
  await b.locator('#menu').click()
  await b.locator('#menu-look').click()
  await b.locator('#partners-look [data-n="2"]').click()
  await b.locator('#close-look').click()
  await expect(card(a, 'Ben')).toBeVisible()
  await checkLayout(a, 'game with an opponent')

  await tapHalf(card(a, 'Ben'), 'left', 3)
  await expect(card(a, 'Ben').locator('.l')).toHaveText('37')
  await checkLayout(a, 'opponent hit')
  await checkLayout(b, 'hit, on his phone')

  await showCmd(a)
  const ben = a.locator('#me-cmdbox .cmd-cell', {hasText: 'Ben'})
  await expect(ben.locator('.cmd-chip')).toHaveCount(2)
  await checkLayout(a, 'commander damage, taken')
  await tapHalf(ben.locator('.cmd-chip').nth(1), 'right', 2)
  await expect(myLife(a)).toHaveText('38')
  await showCmd(a, 'dealt')
  await checkLayout(a, 'commander damage, dealt')

  await a.locator('#menu').click()
  await checkLayout(a, 'Menu')
  await a.locator('#menu-set-life').click()
  await expect(a.locator('#ask-sheet')).toBeVisible()
  await checkLayout(a, 'Set life total')
  const sign = a.locator('#ask-sign')
  if (isIPhone()) {
    await expect(sign).toBeVisible()
    await a.locator('#ask-input').fill('12')
    await sign.click()
    await expect(a.locator('#ask-input')).toHaveValue('-12')
    await checkLayout(a, 'Set life total, ± pressed')
    await a.locator('#ask-input').fill('1200')
  } else {
    await expect(sign).toBeHidden()
    await a.locator('#ask-input').fill('1200')
  }
  await a.locator('#ask-ok').click()
  await expect(myLife(a)).toHaveText('1200')
  await checkLayout(a, 'life 1200')

  await a.locator('#menu').click()
  await a.locator('#menu-look').click()
  await checkLayout(a, 'Name & commander from the Menu')
  await closeSheet(a, 'look-sheet')

  await a.locator('#hist-open').click()
  await expect(a.locator('#hist-list .hist-row').first()).toBeVisible()
  await checkLayout(a, 'Log')
  await closeSheet(a, 'hist-sheet')

  await a.locator('#rng-open').click()
  await checkLayout(a, 'Dice & random picks')
  // Each die and the coin, once the result is shown
  const dice = await a.locator('#rng-dice button[data-sides]').evaluateAll(bs => bs.map(b => b.dataset.sides))
  for (const sides of dice) {
    if (!(await a.locator('#rng-sheet').isVisible())) await a.locator('#rng-open').click()
    await a.locator(`#rng-dice button[data-sides="${sides}"]`).click()
    await expect(a.locator('#roll-show.done')).toBeVisible()
    await checkLayout(a, `rolled d${sides}: ${await a.locator('#roll-v').textContent()}`, '#roll-show')
    // Both coin sides, drawn as they would be
    if (sides === '2') for (const side of ['Heads', 'Tails']) {
      await a.evaluate(t => { document.querySelector('#roll-v').textContent = t }, side)
      await checkLayout(a, `coin: ${side}`, '#roll-show')
    }
    await a.locator('#roll-show').click()
  }
  await a.locator('#rng-open').click()
  await closeSheet(a, 'rng-sheet')

  // From the Menu the sheet stays open, the result in it
  await a.locator('#menu').click()
  await a.locator('#menu-first').click()
  for (const sides of ['20', '2']) {
    await a.locator(`#rng-dice button[data-sides="${sides}"]`).click()
    // Past the room's quick rolls (6, then one every 10 s): it says so in the sheet, then rolls
    if (await a.locator('#rng-sheet #roll-by', {hasText: 'Too many'}).isVisible()) await checkLayout(a, `d${sides} waiting in the sheet`)
    await expect(a.locator('#rng-sheet #roll-show.done #roll-what')).toHaveText(sides === '2' ? 'Coin' : `d${sides}`, {timeout: 25000})
    await checkLayout(a, `rolled d${sides} in the sheet`)
  }
  // Several at once: the most dice, each shown under the total
  for (let i = 1; i < 20; i++) await a.locator('#rng-count-plus').click()
  await expect(a.locator('#rng-count-plus')).toBeDisabled()
  await checkLayout(a, '20 dice chosen')
  await a.locator('#rng-dice button[data-sides="20"]').click()
  await expect(a.locator('#rng-sheet #roll-show.done #roll-what')).toHaveText('20d20', {timeout: 25000})
  await checkLayout(a, 'rolled 20d20 in the sheet')
  await closeSheet(a, 'rng-sheet')

  await a.locator('#menu').click()
  await a.locator('#menu-reset').click()
  await expect(a.locator('#reset-sheet')).toBeVisible()
  await checkLayout(a, 'Reset')
  await closeSheet(a, 'reset-sheet')

  // Ben saw Ann's rolls too: each covers his screen for a moment
  await expect(b.locator('#roll-show')).toBeHidden({timeout: 5000})
  await checkLayout(b, "Ben's game")
  // Android types a minus itself: no ± button
  await b.locator('#menu').click()
  await b.locator('#menu-set-life').click()
  await expect(b.locator('#ask-sheet')).toBeVisible()
  await expect(b.locator('#ask-sign')).toBeHidden()
  await checkLayout(b, 'Set life total on Android')
  await b.locator('#ask-cancel').click()
  await expect(b.locator('#ask-sheet')).toBeHidden()
})
