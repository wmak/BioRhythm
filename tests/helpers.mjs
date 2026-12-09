import {expect} from '@playwright/test'

// One "phone": its own browser context (own storage), named, using the local test room
export async function phone(browser, name, {color = '#a7c7f9', width = 390, height = 844} = {}) {
  const context = await browser.newContext({viewport: {width, height}})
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

export async function host(page, {life = 20, mode = 'normal'} = {}) {
  await page.goto('/?testroom')
  await page.locator(`#start-life [data-life="${life}"]`).click()
  await page.locator(`#game-mode [data-mode="${mode === '1v1' ? 1 : 0}"]`).click()
  await page.locator('#create').click()
  await expect(page.locator('#game')).toBeVisible()
  if (await page.locator('#share-sheet').isVisible()) await page.locator('#share-sheet .sheet-x').click()
  return new URL(page.url()).hash.slice(1)
}

export async function join(page, code) {
  await page.goto(`/?testroom#${code}`)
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

// Tap the left (−) or right (+) half of an element
export async function tapHalf(locator, side, times = 1) {
  const box = await locator.boundingBox()
  const x = side === 'left' ? 8 : box.width - 8
  for (let i = 0; i < times; i++) await locator.click({position: {x, y: box.height / 2}})
}

export async function hold(page, locator, side, ms = 900) {
  const box = await locator.boundingBox()
  await page.mouse.move(box.x + (side === 'left' ? 8 : box.width - 8), box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(ms)
  await page.mouse.up()
}

export async function openMenu(page) { await page.locator('#menu').click() }
export async function closeSheet(page, id) { await page.locator(`#${id} .sheet-x`).click() }
