import {test, expect} from '@playwright/test'
import {host, phone, shown} from './helpers.mjs'

// Putting one character of a code right. Every key used to throw the cursor to the end of the box,
// so K7P-M3X with the P deleted and a Q typed became K7M-3XQ, and was joined at once: "No game",
// and one more wrong guess for the network.

const box = page => page.locator('#code')
// The box with | where the cursor is
const text = page => box(page).evaluate(e => e.value.slice(0, e.selectionStart) + '|' + e.value.slice(e.selectionEnd))
const cursor = (page, at) => box(page).evaluate((e, at) => { e.focus(); e.setSelectionRange(at, at) }, at)
const marked = (code, at) => shown(code).slice(0, at) + '|' + shown(code).slice(at)
// The same code with the character at i another one
const wrongAt = (code, i) => code.slice(0, i) + (code[i] === 'A' ? 'B' : 'A') + code.slice(i + 1)

// A phone whose last try, a code with a wrong character in it, was refused. asked: the games it has asked for since
async function refused(browser, code, i) {
  const page = await phone(browser, 'Ben'), wrong = wrongAt(code, i)
  await page.goto('/?testroom')
  await box(page).fill(wrong)
  await expect(page.locator('#code-error')).toHaveText(`No game ${shown(wrong)}. Check the code, or start a new game.`)
  await expect(box(page)).toHaveValue(shown(wrong))
  const asked = []
  page.on('websocket', ws => { const m = ws.url().match(/\/room\/(\w+)/); if (m) asked.push(m[1]) })
  return {page, wrong, asked}
}
async function joined(page, code) {
  await expect(page.locator('#game')).toBeVisible()
  await expect(page.locator('#room-label')).toHaveAttribute('data-code', code)
}

test('a wrong character is deleted and typed again where it is, and the right code joins', async ({browser}) => {
  const code = await host(await phone(browser, 'Ann'))
  for (const i of [0, 2, 3, 5]) { // the ends, and both sides of the dash
    const {page, asked} = await refused(browser, code, i)
    const at = i < 3 ? i + 1 : i + 2
    await cursor(page, at)
    await page.keyboard.press('Backspace')
    const five = code.slice(0, i) + code.slice(i + 1)
    await expect(box(page)).toHaveValue(shown(five))
    expect((await text(page)).replace('-', '').indexOf('|')).toBe(i) // after the same characters
    await page.keyboard.press(code[i].toLowerCase())
    await joined(page, code)
    expect(asked).toEqual([code]) // and nothing else on the way
  }
})

test('typed into a full box, a character changes nothing and joins nothing', async ({browser}) => {
  const code = await host(await phone(browser, 'Ann'))
  const {page, wrong, asked} = await refused(browser, code, 2)
  // The right one typed first, next to the wrong one
  await cursor(page, 3)
  await page.keyboard.press(code[2])
  expect(await text(page)).toBe(marked(wrong, 3))
  for (const at of [0, 7]) {
    await cursor(page, at)
    await page.keyboard.press('K')
    expect(await text(page)).toBe(marked(wrong, at))
  }
  // Then the wrong one deleted, and the right one typed again. (Or: the wrong one selected and typed over)
  await cursor(page, 3)
  await page.keyboard.press('Backspace')
  await page.keyboard.press(code[2])
  await joined(page, code)
  expect(asked).toEqual([code])
  const other = await refused(browser, code, 4)
  await box(other.page).evaluate(e => { e.focus(); e.setSelectionRange(5, 6) })
  await other.page.keyboard.press(code[4])
  await joined(other.page, code)
  expect(other.asked).toEqual([code])
})

test('Backspace and Delete get past the dash', async ({browser}) => {
  const page = await phone(browser, 'Ben')
  await page.goto('/?testroom')
  await box(page).pressSequentially('k7qm3')
  expect(await text(page)).toBe('K7Q-M3|')
  await cursor(page, 4)
  for (const want of ['K7Q|-M3', 'K7|M-3', 'K|M3']) {
    await page.keyboard.press('Backspace')
    expect(await text(page)).toBe(want)
  }
  await box(page).fill('k7qm3')
  await cursor(page, 3)
  for (const want of ['K7Q-|M3', 'K7Q-|3', 'K7Q|']) {
    await page.keyboard.press('Delete')
    expect(await text(page)).toBe(want)
  }
  // The dash alone taken out of a whole code: it comes back, and nothing is joined again
  const {page: full, wrong, asked} = await refused(browser, 'K7QM3X', 5)
  await cursor(full, 4)
  await full.keyboard.press('Backspace')
  expect(await text(full)).toBe(marked(wrong, 3))
  await expect(full.locator('#lobby')).toBeVisible()
  expect(asked).toEqual([])
})

test('a whole code or a link put in takes the place of what was there', async ({browser}) => {
  const code = await host(await phone(browser, 'Ann'))
  // At the end of the code already there, in the middle of it, over all of it
  for (const [put, from, to] of [[shown(code), 7, 7], [` ${code.toLowerCase()} `, 2, 2], [`https://example.app/?x=1#${code}`, 2, 2], [shown(code), 0, 7]]) {
    const {page, asked} = await refused(browser, code, 2)
    await box(page).evaluate((e, [from, to]) => { e.focus(); e.setSelectionRange(from, to) }, [from, to])
    await page.keyboard.insertText(put)
    await joined(page, code)
    expect(asked).toEqual([code])
  }
})

// A phone's keyboard composes: each key puts in the word being typed again, with the new letter
test('the same from a keyboard that composes words', async ({browser}) => {
  const code = await host(await phone(browser, 'Ann'))
  const {page, wrong, asked} = await refused(browser, code, 2)
  const keyboard = await page.context().newCDPSession(page)
  const compose = (word, over, at = word.length) => keyboard.send('Input.imeSetComposition', {text: word, selectionStart: at, selectionEnd: at,
    ...(over ? {replacementStart: over[0], replacementEnd: over[1]} : {})})
  // The right letter after the wrong one, no room for it: as part of the first half, or of the whole code
  await cursor(page, 3)
  await compose(wrong.slice(0, 3) + code[2], [0, 3])
  expect(await text(page)).toBe(marked(wrong, 3))
  await compose(wrong.slice(0, 3) + code[2] + shown(wrong).slice(3), [0, 7], 4)
  expect(await text(page)).toBe(marked(wrong, 3))
  await expect(page.locator('#lobby')).toBeVisible()
  expect(asked).toEqual([])
  // The wrong one deleted, then the right one
  await page.keyboard.press('Backspace')
  await compose(code[2])
  await joined(page, code)
  expect(asked).toEqual([code])
  // And a code composed from the start: the dash comes by itself, and the sixth character joins
  const other = await phone(browser, 'Cat')
  await other.goto('/?testroom')
  await box(other).focus()
  const keys = await other.context().newCDPSession(other)
  for (const word of [code[0], code.slice(0, 2), code.slice(0, 3)]) await keys.send('Input.imeSetComposition', {text: word, selectionStart: word.length, selectionEnd: word.length})
  await keys.send('Input.insertText', {text: code.slice(0, 3)})
  await keys.send('Input.imeSetComposition', {text: code[3], selectionStart: 1, selectionEnd: 1})
  expect(await text(other)).toBe(shown(code).slice(0, 5) + '|')
  for (const word of [code[4], code.slice(4)]) await keys.send('Input.imeSetComposition', {text: word, selectionStart: word.length, selectionEnd: word.length})
  await joined(other, code)
  // A whole code put in at once that way (one just copied, offered by the keyboard in Firefox) goes in the full box
  const third = await refused(browser, code, 2)
  await cursor(third.page, 7)
  await (await third.page.context().newCDPSession(third.page)).send('Input.imeSetComposition', {text: shown(code), selectionStart: 7, selectionEnd: 7})
  await joined(third.page, code)
  expect(third.asked).toEqual([code])
})
