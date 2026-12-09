import {expect} from '@playwright/test'

// One "phone": its own browser context (own storage), named, using the local test room
// init: an extra script run before the page's own (e.g. to set this phone's clock ahead)
export async function phone(browser, name, {color = '#a7c7f9', width = 390, height = 844, init} = {}) {
  const context = await browser.newContext({viewport: {width, height}})
  if (init) await context.addInitScript(init)
  await context.addInitScript(([n, c]) => {
    if (!localStorage.getItem('biorhythm:name')) {
      localStorage.setItem('biorhythm:name', JSON.stringify(n))
      localStorage.setItem('biorhythm:color', JSON.stringify(c))
    }
  }, [name, color])
  const page = await context.newPage()
  page.on('pageerror', err => { throw err })
  return page
}

// The home page opens on the Join tab; Create is the other tab
export async function openCreate(page) {
  if (await page.locator('#new-card.collapsed').count()) await page.locator('#new-toggle').click()
}

export async function host(page, {life = 20, mode = 'normal', lat = 0} = {}) {
  await page.goto(`/?testroom${lat ? '&lat=' + lat : ''}`)
  await openCreate(page)
  await page.locator(`#start-life [data-life="${life}"]`).click()
  await page.locator(`#game-mode [data-mode="${mode === '1v1' ? 1 : 0}"]`).click()
  await page.locator('#create').click()
  await expect(page.locator('#game')).toBeVisible()
  if (await page.locator('#share-sheet').isVisible()) await page.locator('#share-sheet .sheet-x').click()
  return new URL(page.url()).hash.slice(1)
}

export async function join(page, code, {lat = 0} = {}) {
  await page.goto(`/?testroom${lat ? '&lat=' + lat : ''}#${code}`)
  await expect(page.locator('#game')).toBeVisible()
}

export async function table(page, code) {
  await page.goto('/?testroom')
  await page.locator('#code').fill(code)
  await page.locator('#join-table').click()
  await expect(page.locator('#table')).toBeVisible()
  if (await page.locator('#share-sheet').isVisible()) await page.locator('#share-sheet .sheet-x').click()
}

export const myLife = page => page.locator('#me-life')
export const card = (page, name) => page.locator('#others .other', {has: page.locator('.n', {hasText: name})})

// Cards are redrawn on every update, so a box read at that moment can come back empty: ask again
async function boxOf(locator) {
  for (let i = 0; i < 40; i++) {
    const box = await locator.boundingBox().catch(() => null)
    if (box) return box
    await locator.page().waitForTimeout(50)
  }
  throw new Error(`no box for ${locator}`)
}

// Tap the left (−) or right (+) half of an element
export async function tapHalf(locator, side, times = 1) {
  const box = await boxOf(locator)
  const x = side === 'left' ? 8 : box.width - 8
  for (let i = 0; i < times; i++) await locator.click({position: {x, y: box.height / 2}})
}

export async function hold(page, locator, side, ms = 900) {
  const box = await boxOf(locator)
  await page.mouse.move(box.x + (side === 'left' ? 8 : box.width - 8), box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(ms)
  await page.mouse.up()
}

export async function openMenu(page) { await page.locator('#menu').click() }
export async function closeSheet(page, id) { await page.locator(`#${id} .sheet-x`).click() }
