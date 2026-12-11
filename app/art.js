// Colour and commander art: the Look sheet, pictures, and Scryfall search.
import {$, ART_FULL_PX, ART_THUMB_MAX_CHARS, ART_THUMB_PX, demo, safeArt, store, testroom} from './env.js'
import {renderLookPreview, renderSwatches, sendName} from './lobby.js'
import {renderMe} from './player.js'
import {myArt, myCommanders, myName, setMyArt} from './prefs.js'
import {publish} from './sync.js'

// ---------- Look: colour + commander art ----------
export function renderArtStrip(el, urls, own = false) {
  const shown = urls.map(u => safeArt(u, own)).filter(Boolean)
  el.replaceChildren(...shown.map(u => {
    const d = document.createElement('div')
    d.style.backgroundImage = `url(${u})`
    return d
  }))
}

export let artSlotPicking = 0

export function renderArtSlots() {
  const count = myCommanders === 2 ? 2 : 1
  $('art-slots').replaceChildren(...Array.from({length: count}, (_, i) => {
    const slot = document.createElement('div')
    slot.className = 'art-slot'
    // Preview of the chosen art (art comes only from the Scryfall search now)
    const pick = document.createElement('div')
    pick.className = 'art-pick has'
    pick.hidden = !myArt[i]
    pick.style.backgroundImage = myArt[i] ? `url(${myArt[i].thumb})` : ''
    // Tap the art to step through the card's other printings
    if (myArt[i]?.name) { pick.classList.add('cycle'); pick.onclick = () => nextPrinting(i, pick) }
    // Or search Scryfall for the commander and use its art
    const search = document.createElement('input')
    search.className = 'art-search'
    search.type = 'search'
    search.placeholder = count === 2 ? `Find partner ${i ? 'B' : 'A'}…` : 'Find your commander…'
    search.autocomplete = 'off'
    search.spellcheck = false
    search.value = myArt[i]?.name ?? ''
    const list = document.createElement('div')
    list.className = 'art-results'
    search.oninput = () => suggestCards(search.value, list, name => useCardArt(i, name, search, list))
    slot.append(search, list, pick)
    if (myArt[i]?.artist) {
      const credit = document.createElement('div')
      credit.className = 'art-credit'
      const n = myArt[i].prints?.length
      credit.textContent = n ? `Art ${myArt[i].printIdx + 1} of ${n} · ${myArt[i].artist}` : `Art: ${myArt[i].artist} · tap the art for other printings`
      slot.append(credit)
    }
    if (myArt[i]) {
      const rm = document.createElement('button')
      rm.className = 'art-remove'
      rm.textContent = 'Clear'
      rm.onclick = () => setArt(i, null)
      slot.append(rm)
    }
    return slot
  }))
}

export async function loadImage(file) {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    return img
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function downscale(img, maxPx, quality) {
  const scale = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight))
  const c = document.createElement('canvas')
  c.width = Math.round(img.naturalWidth * scale)
  c.height = Math.round(img.naturalHeight * scale)
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', quality)
}

export function makeThumb(img) {
  for (const [px, q] of [[ART_THUMB_PX, .7], [ART_THUMB_PX, .5], [160, .5], [120, .4]]) {
    const d = downscale(img, px, q)
    if (d.length <= ART_THUMB_MAX_CHARS) return d
  }
  return null
}

export function setArt(i, value) {
  setMyArt([...myArt])
  myArt[i] = value
  publish() // my commanders' names go with my profile
  if (!store.set('biorhythm:art', myArt)) {
    // Storage full: keep only the small versions
    setMyArt(myArt.map(a => a && {full: a.thumb, thumb: a.thumb}))
    store.set('biorhythm:art', myArt)
  }
  renderArtSlots()
  renderLookPreview()
  renderMe()
  publishArt()
}

// Other phones get only the art's address on Scryfall's image server (cards.scryfall.io, no rate
// limit) and load the picture from there: a few dozen bytes instead of a ~20 KB picture each.
// The pictures kept on this phone (full, thumb) are for my own screen.
export const artUrl = a => a?.url && safeArt(a.url) === a.url ? a.url : null
export function publishArt() {
  publish() // my profile carries the art's addresses
  fillArtUrls()
}
// Art chosen before its address was kept: look it up once by the commander's name (through the
// same throttled, cached Scryfall queue as the search). Never in the demo or the tests.
export let artUrlsFilling = false
export async function fillArtUrls() {
  if (demo || testroom || artUrlsFilling || !myArt.some(a => a?.name && !artUrl(a))) return
  artUrlsFilling = true
  try {
    for (const [i, a] of myArt.entries()) {
      if (!a?.name || artUrl(a)) continue
      const card = await sfFetch(`/cards/named?exact=${encodeURIComponent(a.name)}`)
      const face = card.image_uris ? card : card.card_faces?.[0]
      const url = face?.image_uris?.art_crop
      if (url && safeArt(url) === url && myArt[i] === a) {
        setMyArt(myArt.map((x, k) => k === i ? {...x, url} : x))
        store.set('biorhythm:art', myArt)
      }
    }
    publish()
  } catch (err) { console.warn('art address', err) }
  artUrlsFilling = false
}


// ---------- Commander art from Scryfall ----------
// Name suggestions come from Scryfall's autocomplete; picking one looks the card up once and
// loads its art crop from Scryfall's image server (cards.scryfall.io, which has no limit).
// Scryfall's limits (scryfall.com/docs/api/rate-limits): autocomplete 10/s, /cards/named 2/s,
// and a 429 locks you out for 30s. So: typing is debounced, one request runs at a time with
// at least 250ms between autocompletes and 500ms between named lookups, results are cached
// (card lookups for 24h), stale searches are cancelled, and any 429 or network error pauses
// every Scryfall call for 30s with no retry loop. Only the typed text is sent.
export const SCRYFALL = 'https://api.scryfall.com'
export const SF_DAY = 24 * 60 * 60 * 1000
export const sfCache = new Map(Object.entries(store.get('biorhythm:sfCache', {})).filter(([, v]) => Date.now() - (v.at ?? 0) < SF_DAY))
export let sfLast = 0, sfChain = Promise.resolve(), sfTimer = null, sfAbort = null, sfPausedUntil = 0
export class SfBusy extends Error {}
export function sfFetch(path, signal) {
  const hit = sfCache.get(path)
  if (hit) return Promise.resolve(hit.data)
  const gap = /^\/cards\/(named|search)/.test(path) ? 500 : 250 // Scryfall: 2/s for these, 10/s for the rest
  const run = sfChain.then(async () => {
    if (Date.now() < sfPausedUntil) throw new SfBusy()
    const wait = Math.max(0, sfLast + gap - Date.now())
    if (wait) await new Promise(r => setTimeout(r, wait))
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError')
    sfLast = Date.now()
    let res
    try { res = await fetch(SCRYFALL + path, {headers: {Accept: 'application/json'}, signal}) }
    catch (err) { if (err.name !== 'AbortError') sfPausedUntil = Date.now() + 30000; throw err.name === 'AbortError' ? err : new SfBusy() }
    if (res.status === 429 || res.status >= 500) { sfPausedUntil = Date.now() + 30000; throw new SfBusy() }
    if (!res.ok) throw new Error('Scryfall ' + res.status)
    const data = await res.json()
    sfCache.set(path, {at: Date.now(), data})
    store.set('biorhythm:sfCache', Object.fromEntries([...sfCache].slice(-150)))
    return data
  })
  sfChain = run.catch(() => {})
  return run
}
export const sfBusyMsg = '<p class="hint">Search busy, try again in a moment.</p>'
export function suggestCards(q, list, onPick) {
  clearTimeout(sfTimer)
  sfAbort?.abort()
  q = q.trim()
  if (q.length < 2) { list.replaceChildren(); return }
  sfTimer = setTimeout(async () => {
    sfAbort = new AbortController()
    try {
      const data = await sfFetch(`/cards/autocomplete?q=${encodeURIComponent(q)}`, sfAbort.signal)
      list.replaceChildren(...(data.data || []).slice(0, 8).map(name => {
        const b = document.createElement('button')
        b.className = 'art-result'
        b.textContent = name
        b.onclick = () => onPick(name)
        return b
      }))
      if (!data.data?.length) list.innerHTML = '<p class="hint">No cards found.</p>'
    } catch (err) {
      if (err.name !== 'AbortError') list.innerHTML = sfBusyMsg
    }
  }, 300)
}
export async function useCardArt(i, name, input, list) {
  list.innerHTML = '<p class="hint">Loading art…</p>'
  try {
    const card = await sfFetch(`/cards/named?exact=${encodeURIComponent(name)}`)
    const face = card.image_uris ? card : card.card_faces?.[0]
    const url = face?.image_uris?.art_crop
    if (!url) throw new Error('no art')
    const artist = face.artist ?? card.artist ?? ''
    const blob = await (await fetch(url)).blob() // cards.scryfall.io: their image server, not the API
    const img = await loadImage(blob)
    const thumb = makeThumb(img)
    if (!thumb) throw new Error('image too large')
    setArt(i, {full: downscale(img, ART_FULL_PX, .8), thumb, name: card.name, artist, url})
    input.value = card.name
    list.replaceChildren()
  } catch (err) {
    console.warn('scryfall art', err)
    list.innerHTML = err instanceof SfBusy ? sfBusyMsg : '<p class="hint">Couldn\'t load that card\'s art.</p>'
  }
}

// Other printings of the chosen commander: one search request the first time the art is tapped
// (same throttle and back-off as the rest), then stepping through costs no API calls because
// the images come from cards.scryfall.io.
export async function nextPrinting(i, el) {
  const a = myArt[i]
  if (!a?.name || el.classList.contains('busy')) return
  el.classList.add('busy')
  try {
    let prints = a.prints
    if (!prints) {
      const card = await sfFetch(`/cards/named?exact=${encodeURIComponent(a.name)}`)
      const path = (card.prints_search_uri || '').replace(SCRYFALL, '')
      if (!path.startsWith('/cards/search')) throw new Error('no printings')
      const data = await sfFetch(path)
      prints = (data.data || []).map(c => {
        const face = c.image_uris ? c : c.card_faces?.[0]
        return face?.image_uris?.art_crop ? {url: face.image_uris.art_crop, artist: face.artist ?? c.artist ?? '', ill: face.illustration_id ?? c.illustration_id} : null
      }).filter(Boolean)
      // Several printings share the same artwork; keep each picture once
      prints = prints.filter((p, k) => !p.ill || prints.findIndex(q => q.ill === p.ill) === k)
    }
    if (prints.length < 2) { el.classList.remove('busy'); return }
    const cur = a.printIdx ?? Math.max(0, prints.findIndex(p => p.url === a.url))
    const idx = (cur + 1) % prints.length
    const img = await loadImage(await (await fetch(prints[idx].url)).blob())
    const thumb = makeThumb(img)
    if (!thumb) throw new Error('image too large')
    setArt(i, {full: downscale(img, ART_FULL_PX, .8), thumb, name: a.name, artist: prints[idx].artist, url: prints[idx].url, prints, printIdx: idx})
  } catch (err) {
    console.warn('printings', err)
  }
  el.classList.remove('busy')
}

export function openLook() {
  $('look-name').value = myName
  renderSwatches()
  renderArtSlots()
  $('look-sheet').showModal()
}
$('open-look').onclick = openLook
$('menu-look').onclick = () => { $('menu-sheet').close(); openLook() }
$('close-look').onclick = () => $('look-sheet').close()
$('look-sheet').addEventListener('close', sendName) // (closed while the name was still being typed)
renderLookPreview()
