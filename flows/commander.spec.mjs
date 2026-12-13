import {APP, checkLayout, expect, test} from './layout.mjs'
import {openCreate} from '../tests/helpers.mjs'

// Home → Name & commander → Partners → find and pick both commanders → step through their art →
// Done → start a game. The layout is checked at each step, keyboard up while typing.
test('commander flow: partners, search, art, into a game', async ({phone}) => {
  const p = await phone('Ann')
  await p.goto(APP)
  await openCreate(p)
  await checkLayout(p, 'home')

  await p.locator('#open-look').click()
  await expect(p.locator('#look-sheet')).toBeVisible()
  await checkLayout(p, 'Name & commander')
  await p.locator('#partners-look [data-n="2"]').click()
  await expect(p.locator('.art-search')).toHaveCount(2)
  await checkLayout(p, 'Partners chosen')

  const pickCommander = async (i, typed, name) => {
    const box = p.locator('.art-search').nth(i)
    await box.click()
    await checkLayout(p, `search box ${i + 1} focused`)
    await box.pressSequentially(typed, {delay: 40})
    await expect(p.locator('.art-result').first()).toBeVisible()
    await checkLayout(p, `suggestions for "${typed}"`)
    await p.locator('.art-result', {hasText: name}).click()
    await expect(p.locator('.art-search').nth(i)).toHaveValue(name)
    await expect(p.locator('.art-slot').nth(i).locator('.art-pick')).toBeVisible()
    await checkLayout(p, `${name} picked`)
  }
  await pickCommander(0, 'Thras', 'Thrasios, Triton Hero')

  // Tap the art: right half forward, left half back
  const art = p.locator('.art-slot').nth(0).locator('.art-pick')
  const credit = p.locator('.art-slot').nth(0).locator('.art-credit')
  const tapArt = async side => { const b = await art.boundingBox(); await art.click({position: {x: side === 'right' ? b.width - 10 : 10, y: b.height / 2}}) }
  await tapArt('right')
  await expect(credit).toHaveText('Art 2 of 3 · Artist Two')
  await tapArt('right')
  await expect(credit).toHaveText('Art 3 of 3 · Artist Three')
  await tapArt('left')
  await expect(credit).toHaveText('Art 2 of 3 · Artist Two')
  await checkLayout(p, 'art stepped')

  await pickCommander(1, 'Tym', 'Tymna the Weaver')

  // Commanders only off and on again while suggestions show
  const box = p.locator('.art-search').nth(1)
  await box.click()
  await box.fill('')
  await box.pressSequentially('Kren', {delay: 40})
  await expect(p.locator('.art-result').first()).toBeVisible()
  await p.locator('#art-commanders').click()
  await checkLayout(p, 'Commanders only ticked off')
  await p.locator('#art-commanders').click()
  await p.locator('.art-search').nth(1).click()
  await p.locator('.art-search').nth(1).fill('Tymna the Weaver')

  await p.locator('#close-look').click()
  await expect(p.locator('#look-sheet')).toBeHidden()
  await checkLayout(p, 'home, commanders chosen')

  await p.locator('#create').click()
  await expect(p.locator('#game')).toBeVisible()
  if (await p.locator('#share-sheet').isVisible()) {
    await checkLayout(p, 'share sheet')
    await p.locator('#share-sheet .sheet-x').click()
  }
  await checkLayout(p, 'game')
})
