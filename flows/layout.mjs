import {devices, expect, test as base} from '@playwright/test'
import {fakeScryfall} from './scryfall.mjs'

// One phone for a flow walk: the project's screen size, a fake Scryfall, a stand-in keyboard,
// and the name and colour already set. A fixture, so each test's phones are closed after it
// (which is also when a recording, FLOW_VIDEO, is written).
export const test = base.extend({
  phone: async ({browser}, use, info) => {
    const made = []
    // device: a phone from Playwright's list (e.g. 'Pixel 7') instead of the run's own
    await use(async (name, {color = '#a7c7f9', device} = {}) => {
      const {viewport, userAgent, deviceScaleFactor, isMobile, hasTouch} = device ? devices[device] : info.project.use
      // FLOW_VIDEO=dir records each phone to a video there, the size of its screen
      const recordVideo = process.env.FLOW_VIDEO ? {dir: process.env.FLOW_VIDEO, size: viewport} : undefined
      const context = await browser.newContext({viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, reducedMotion: 'reduce', recordVideo})
      made.push(context)
      await fakeScryfall(context)
      await context.addInitScript(keyboard)
      await context.addInitScript(([n, c]) => {
        if (!localStorage.getItem('biorhythm:name')) {
          localStorage.setItem('biorhythm:name', JSON.stringify(n))
          localStorage.setItem('biorhythm:color', JSON.stringify(c))
        }
      }, [name, color])
      const page = await context.newPage()
      page.on('pageerror', err => { throw err })
      return page
    })
    for (const c of made) await c.close()
  },
})
export {expect}

// Stand-in for a phone's keyboard: while a text box has focus, the visual viewport is this much
// shorter (as Chrome on Android and Safari on iPhone report it), with the resize event they send.
// Anything below its bottom is under the keyboard.
export const KEYBOARD_PX = 300
function keyboard() {
  const vv = window.visualViewport
  const typing = () => document.activeElement?.matches?.('input:not([type=checkbox]):not([type=color]), textarea')
  Object.defineProperty(vv, 'height', {get: () => innerHeight - (typing() ? 300 : 0)})
  let was = false
  const check = () => { const now = !!typing(); if (now !== was) { was = now; vv.dispatchEvent(new Event('resize')) } }
  document.addEventListener('focusin', check)
  document.addEventListener('focusout', () => setTimeout(check))
}

// Every control that can be seen in `scope` (default: the open sheet, or the page), where a tap
// at its middle would land on something else: covered by another control, cut off, or under
// the keyboard. Each problem is "what (where): what's on top".
export async function layoutProblems(page, scope) {
  return page.evaluate(sel => {
    const label = el => {
      if (!el) return 'nothing'
      const id = el.id ? '#' + el.id : ''
      const cls = typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).join('.') : ''
      const text = (el.getAttribute('aria-label') || el.placeholder || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 24)
      return `${el.tagName.toLowerCase()}${id}${cls}${text ? ` "${text}"` : ''}`
    }
    const root = (sel && document.querySelector(sel)) || [...document.querySelectorAll('dialog[open]')].pop() || document.body
    const view = {top: 0, left: 0, right: innerWidth, bottom: innerHeight}, keyboardTop = visualViewport.height
    // The part of the screen an element can be seen in: the view, cut by every scrolling box it's in
    const clip = el => {
      const r = {...view}
      for (let p = el.parentElement; p; p = p.parentElement) {
        const s = getComputedStyle(p)
        if (!/(auto|scroll|hidden)/.test(s.overflow + s.overflowY + s.overflowX)) continue
        const b = p.getBoundingClientRect()
        r.top = Math.max(r.top, b.top); r.left = Math.max(r.left, b.left)
        r.right = Math.min(r.right, b.right); r.bottom = Math.min(r.bottom, b.bottom)
      }
      return r
    }
    const ancestry = function* (e) { for (; e; e = e.parentElement) yield e }
    const problems = []
    const controls = root.querySelectorAll('button, input:not([type=color]), select, textarea, a[href], [role=button], .art-pick.cycle, .cmd-chip')
    for (const el of controls) {
      if (el.closest('[hidden]') || el.getAttribute('aria-hidden') === 'true') continue
      const s = getComputedStyle(el)
      if (s.visibility === 'hidden' || s.display === 'none' || +s.opacity === 0) continue
      // A link that wraps onto two lines: its first line
      const b = el.matches('a') ? el.getClientRects()[0] : el.getBoundingClientRect()
      if (!b || b.width < 2 || b.height < 2) continue
      const c = clip(el)
      const x = b.left + b.width / 2, y = b.top + b.height / 2
      // Scrolled out of sight (wholly, or its middle) is fine: the user can scroll to it. Only what
      // shows is checked. Under the keyboard matters for the box being typed in and its suggestions.
      if (y < c.top || y > c.bottom || x < c.left || x > c.right) continue
      if (y > keyboardTop) { if (el === document.activeElement || el.matches('.art-result')) problems.push(`${label(el)}: under the keyboard`); continue }
      // Its middle, and in from each edge (a control half under another is as bad): the first
      // point where a tap would land on something else
      const points = [[x, y], [b.left + b.width * .1, y], [b.left + b.width * .9, y], [x, b.top + b.height * .2], [x, b.top + b.height * .8]]
      const covered = points.map(([px, py]) => {
        if (py < c.top || py > Math.min(c.bottom, keyboardTop) || px < c.left || px > c.right) return null
        const hit = document.elementFromPoint(px, py)
        if (hit === el || el.contains(hit) || hit?.closest('label')?.contains(el)) return null
        // A list floating over the sheet on purpose (the commander suggestions)
        if (hit?.closest('.art-results') && !el.closest('.art-results')) return null
        // A text box's own buttons inside it (the search box's ×)
        if (el.matches('input') && el.parentElement.contains(hit) && !el.parentElement.matches('.field, dialog')) return null
        // A control laid on part of a wider one on purpose (a row that folds open, with its own
        // buttons on top): what's on top fits inside it, give or take a few pixels
        const top = hit?.closest('button, input, a[href], [role=button], [role=group], .seg')
        if (top) { const t = top.getBoundingClientRect(); if (t.left >= b.left - 4 && t.right <= b.right + 4 && t.top >= b.top - 4 && t.bottom <= b.bottom + 4) return null }
        // Something the user scrolled under a sheet's own pinned control (its ✕) is ordinary
        // scrolling; but not in the part they're working in (the section of the box with focus),
        // where the app scrolls for them
        const pinned = hit && [...ancestry(hit)].some(e => /sticky|fixed/.test(getComputedStyle(e).position) && root.contains(e) && e !== root)
        const working = document.activeElement !== document.body && el.closest('.field') && el.closest('.field') === document.activeElement.closest('.field')
        if (pinned && root.scrollTop > 0 && !working) return null
        return {hit, px, py}
      }).find(Boolean)
      if (!covered) continue
      const {hit} = covered
      problems.push(`${label(el)} (${Math.round(covered.px)},${Math.round(covered.py)}): covered by ${label(hit)}`)
    }
    // Sideways scrolling: the page, or the sheet
    const w = document.scrollingElement
    if (w.scrollWidth > w.clientWidth + 1) problems.push(`page scrolls sideways (${w.scrollWidth} > ${w.clientWidth})`)
    if (root !== document.body && root.scrollWidth > root.clientWidth + 1) problems.push(`${label(root)} scrolls sideways (${root.scrollWidth} > ${root.clientWidth})`)
    return problems
  }, scope)
}

// Fails the test with every layout problem found at this step
export async function checkLayout(page, step, scope) {
  await page.waitForTimeout(120) // let a scroll or redraw settle
  const problems = await layoutProblems(page, scope)
  expect(problems, `layout at "${step}"`).toEqual([])
}

export const isIPhone = () => /iPhone/.test(base.info().project.use.userAgent ?? '')

// The app at its real speed (test pages otherwise run its timers 10x faster), so a flow sees
// each screen for as long as a user would
export const APP = '/?testroom&speed=1'
export async function host(page, {life = 40} = {}) {
  await page.goto(APP)
  await expect(page.locator('#swatches .swatch').first()).toBeAttached()
  await page.evaluate(() => { if (document.querySelector('#new-card.collapsed')) document.querySelector('#new-toggle').click() })
  await page.locator(`#start-life [data-life="${life}"]`).click()
  await page.locator('#create').click()
  await expect(page.locator('#game')).toBeVisible()
  if (await page.locator('#share-sheet').isVisible()) await page.locator('#share-sheet .sheet-x').click()
  return new URL(page.url()).hash.slice(1)
}
export async function join(page, code) {
  await page.goto(`${APP}#${code}`)
  await expect(page.locator('#game')).toBeVisible()
}
