// A fake Scryfall for the flow walks: a few commanders, each with three printings, and a
// one-pixel picture for every image on cards.scryfall.io.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const API = 'https://api.scryfall.com'
export const COMMANDERS = [
  'Thrasios, Triton Hero', 'Tymna the Weaver', 'Kraum, Ludevic\'s Opus', 'Krenko, Mob Boss', 'Krenko, Tin Street Kingpin',
  'Atraxa, Praetors\' Voice', 'Ezuri, Renegade Leader', 'Ezuri, Claw of Progress', 'Sisay, Weatherlight Captain',
  'Agent of the Iron Throne', 'Gwenna, Eyes of Gaea', 'Ishai, Ojutai Dragonspeaker',
]
const slug = name => name.toLowerCase().replace(/[^a-z]+/g, '-')
const art = (name, k) => `https://cards.scryfall.io/art_crop/front/${slug(name)}/${k}.jpg`
const card = name => ({
  object: 'card', name, image_status: 'highres_scan', artist: 'Artist One',
  illustration_id: slug(name) + '-0', image_uris: {art_crop: art(name, 0)},
  prints_search_uri: `${API}/cards/search?order=released&q=oracleid%3A${slug(name)}&unique=prints`,
})
const prints = name => ({object: 'list', data: [0, 1, 2].map(k => ({
  ...card(name), artist: ['Artist One', 'Artist Two', 'Artist Three'][k], illustration_id: `${slug(name)}-${k}`, image_uris: {art_crop: art(name, k)},
}))})
const match = q => COMMANDERS.filter(n => n.toLowerCase().includes(q.toLowerCase()))

// calls: every API path asked for, to check the app's own cache and throttling if wanted
export async function fakeScryfall(context, calls = []) {
  await context.route('https://cards.scryfall.io/**', r => r.fulfill({contentType: 'image/png', body: PNG}))
  await context.route(API + '/**', r => {
    const url = new URL(r.request().url())
    calls.push(url.pathname + url.search)
    const q = url.searchParams.get('q') ?? ''
    const json = (body, status = 200) => r.fulfill({status, contentType: 'application/json', body: JSON.stringify(body)})
    if (url.pathname === '/cards/autocomplete') return json({object: 'catalog', data: match(q)})
    if (url.pathname === '/cards/named') {
      const name = COMMANDERS.find(n => n === url.searchParams.get('exact'))
      return name ? json(card(name)) : json({object: 'error', status: 404}, 404)
    }
    if (url.pathname === '/cards/search') {
      const oracle = q.match(/^oracleid:(.+)$/)
      if (oracle) return json(prints(COMMANDERS.find(n => slug(n) === oracle[1])))
      const found = match(q.replace(/ is:commander$/, ''))
      return found.length ? json({object: 'list', data: found.map(card)}) : json({object: 'error', status: 404}, 404)
    }
    return json({object: 'error', status: 404}, 404)
  })
}
