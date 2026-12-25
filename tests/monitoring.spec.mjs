import {expect, test} from '@playwright/test'
import {track} from './helpers.mjs'

// Crash reports (sentry.js): nothing private leaves the phone, and what arrives is still useful.
// Tests can't fetch Sentry's SDK, so a stand-in answers at its address. The reports it's given to
// send are the real SDK's (11.25.0), recorded in the real app and shortened.

// Runs in the page in place of the SDK. sdk.report sends a report the way the SDK does: through the
// hook for its kind, if sentry.js gave one, then the transport. sdk.sent is what reaches Sentry.
function standIn() {
  const sdk = window.sdk = {options: null, on: {}, sent: []}
  const HOOKS = {event: 'beforeSend', span: 'beforeSendSpan', log: 'beforeSendLog', trace_metric: 'beforeSendMetric'}
  sdk.report = async (type, item, headers = {}) => {
    const {options} = sdk
    // Every report asks Sentry to record the sender's address (auto), unless the SDK is told not to
    const infer_ip = (options.dataCollection?.userInfo ?? true) ? 'auto' : 'never'
    if (options.beforeBreadcrumb) item.breadcrumbs?.forEach(b => options.beforeBreadcrumb(b))
    item = options[HOOKS[type]]?.(item) ?? item
    const payload = type === 'event' ? {...item, user: options.initialScope.user, sdk: {settings: {infer_ip}}}
      : type === 'session' ? item : {version: 2, ingest_settings: {infer_ip}, items: [item]}
    await (options.transport ?? window.Sentry.makeFetchTransport)({}).send([headers, [[{type}, payload]]])
    return sdk.sent.at(-1)
  }
  const log = level => (body, attributes) => { sdk.report('log', {level, body, attributes}) }
  // Reports are sent as JSON, an object inside itself cut short
  const json = e => {
    const up = []
    return JSON.parse(JSON.stringify(e, function (key, value) {
      while (up.length && up.at(-1) !== this) up.pop() // (this: what the value is in)
      if (up.includes(value)) return '[Circular ~]'
      if (value && typeof value === 'object') up.push(value)
      return value
    }))
  }
  window.Sentry = {
    init: o => { sdk.options = o },
    getClient: () => ({on: (name, fn) => { sdk.on[name] = fn }}),
    browserTracingIntegration: () => ({name: 'BrowserTracing'}),
    consoleLoggingIntegration: () => ({name: 'ConsoleLogs'}),
    makeFetchTransport: () => ({send: async e => { sdk.sent.push(json(e)); return {} }, flush: async () => true}),
    captureException: (e, {extra}) => { sdk.report('event', {exception: {values: [{type: e.name, value: e.message}]}, extra}) },
    logger: {info: log('info'), warn: log('warn'), error: log('error')},
    startSpan: ({name, attributes}, fn) => { sdk.report('span', {name, attributes}); return fn() },
  }
}

// The real page with crash reports on (?sentry); nothing leaves this computer. until: a promise the
// SDK's file waits for.
async function monitored(browser, {until} = {}) {
  const context = await track(await browser.newContext({viewport: {width: 390, height: 844}, reducedMotion: 'reduce', serviceWorkers: 'block'}))
  // (the page checks the SDK's file against its hash, which the stand-in can't have)
  await context.addInitScript(() => Object.defineProperty(HTMLScriptElement.prototype, 'integrity', {get: () => '', set() {}}))
  await context.route('https://*.sentry.io/**', r => r.fulfill({headers: {'access-control-allow-origin': '*'}}))
  await context.route('https://browser.sentry-cdn.com/**', async r => {
    await until
    await r.fulfill({contentType: 'text/javascript', headers: {'access-control-allow-origin': '*'}, body: `(${standIn})()`})
  })
  const page = await context.newPage()
  await page.goto('/?sentry', {waitUntil: 'domcontentloaded'})
  if (!until) await page.waitForFunction(() => window.sdk?.options)
  return page
}

// The game in these reports is K7QM3X, its players are Zorblaxa, Quibble "Q" Lee and Vex] > Wumpus,
// and wibblefrotz was typed in the commander search
const PRIVATE = /zorblaxa|quibble|\blee\b|\bvex\b|wumpus|k7q-?m3x|wibblefrotz/i

// Sends a report and checks what left. It's written once, as t(what the SDK makes, what may leave):
// all the rest must arrive as it was, to say what happened, where, in which version and to how many.
async function leaves(page, type, report, headers = () => ({})) {
  const got = await page.evaluate(call => window.sdk.report(...call), [type, report(raw => raw), headers(raw => raw)])
  const {user, sdk, ...item} = got[1][0][1].items?.[0] ?? got[1][0][1] // (these two are the stand-in's own)
  expect(item).toEqual(report((raw, clean) => clean))
  expect(got[0]).toEqual(headers((raw, clean) => clean))
  expect(JSON.stringify(got)).not.toMatch(PRIVATE)
}

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1'
const QUOTA = t => t("Failed to execute 'setItem' on 'Storage': Setting the value of 'biorhythm:ops:K7QM3X' exceeded the quota.",
  "Failed to execute 'setItem' on 'Storage': Setting the value of 'biorhythm:ops:····' exceeded the quota.")
const quotaError = t => ({message: QUOTA(t), name: 'QuotaExceededError', stack: `QuotaExceededError: ${QUOTA(t)}\n    at Object.set (https://bio.example/app/env.js:74:24)\n    at saveNow (https://bio.example/app/store.js:487:6)`})

const errorReport = t => ({
  exception: {values: [{
    type: 'TypeError',
    value: t('bad address https://bio.example/?a=1#K7QM3X (K7Q-M3X)', 'bad address https://bio.example/ (····)'),
    stacktrace: {frames: [
      {filename: 'https://bio.example/app/store.js', function: 'saveNow', in_app: true, lineno: 487, colno: 6},
      {filename: t('https://bio.example/#K7QM3X', 'https://bio.example/'), function: '?', in_app: true, lineno: 1, colno: 1},
    ]},
    mechanism: {type: 'auto.browser.global_handlers.onerror', handled: false},
  }]},
  level: 'error', platform: 'javascript', timestamp: 1798154736.715, transaction: '/',
  event_id: '4cc561834540481da9b7436293b15587', environment: 'production', release: 'biorhythm@2026-12-23.000309',
  request: {url: t('https://bio.example/#K7QM3X', 'https://bio.example/'), headers: {'User-Agent': UA}},
  contexts: {trace: {trace_id: '6d3551e987a24f13b34bec2969884b00', span_id: '9b1705cf596bc01e'}, culture: {locale: 'en-US', timezone: 'America/Toronto'}},
  extra: {
    where: t('https://bio.example/#k7q-m3x', 'https://bio.example/'),
    arguments: [{type: 'click', isTrusted: true, target: t('[HTMLElement: li.who > button.who-rm[aria-label="Remove Quibble "Q" Lee"]]', '[HTMLElement: li.who > button.who-rm]')}],
    __serialized__: {[t('ns-A|biorhythm:snap:K7QM3X', 'ns-A|biorhythm:snap:····')]: 'wss://sync.example', again: '[Circular ~]'},
  },
  breadcrumbs: [
    {category: 'navigation', data: {from: '/', to: t('/#K7QM3X', '/')}},
    {category: 'ui.click', message: 'body > main#game.screen > header.bar > button#menu.icon-btn.text-btn'},
    {category: 'ui.click', message: t('button#share.chip[aria-label="Show room code and connection"] > span#room-label', 'button#share.chip > span#room-label')},
    {category: 'ui.click', message: t('svg[aria-label="Scan to join K7Q-M3X: https://bio.example/#K7QM3X"] > rect', 'svg > rect')},
    {category: 'ui.click', message: t('ul#share-who.share-who-list > li.who > span.who-ic.on[title="Connected · Zorblaxa, Vex] > Wumpus"] > svg', 'ul#share-who.share-who-list > li.who > span.who-ic.on > svg')},
    {category: 'ui.click', message: t('li.who > button.who-rm[aria-label="Remove Vex] > Wumpus"]', 'li.who > button.who-rm')},
    {category: 'ui.input', message: 'div.art-slot > div.art-search-box > input.art-search[type="search"]'},
    {category: 'fetch', type: 'http', data: {method: 'GET', status_code: 200, __span: '80515a845a932d30', url: t('https://api.scryfall.com/cards/search?unique=cards&order=name&q=wibblefrotz%20is%3Acommander', 'https://api.scryfall.com/cards/search')}},
    {category: 'console', level: 'warning', message: `storage full, not saved: ${t('biorhythm:ops:K7QM3X', 'biorhythm:ops:····')} QuotaExceededError: ${QUOTA(t)}`,
      data: {logger: 'console', arguments: ['storage full, not saved:', t('biorhythm:ops:K7QM3X', 'biorhythm:ops:····'), quotaError(t)]}},
  ],
})

test('an error report leaves without names, room codes and searches, and otherwise unharmed', async ({browser}) => {
  const page = await monitored(browser)
  await leaves(page, 'event', errorReport)
})

test('spans leave without names, room codes and searches, and otherwise unharmed', async ({browser}) => {
  const page = await monitored(browser)
  const span = (name, op, own) => ({
    name, trace_id: '88faa9e662c443fe886db1a5b8a875fb', span_id: 'bae5e57101498d5f', parent_span_id: '9a9e591eaa49459a',
    start_timestamp: 1798154714.1904, end_timestamp: 1798154714.4064, is_segment: false, status: 'ok',
    attributes: {'sentry.op': op, ...own, 'sentry.release': 'biorhythm@2026-12-23.000309', 'sentry.previous_trace': '88faa9e662c443fe886db1a5b8a875fb-9a9e591eaa49459a-1', 'user.id': '9eef5b6308a2db21cab34619', 'user_agent.original': UA},
  })
  // How quickly a tap was answered (INP), what moved (CLS) and the largest thing drawn (LCP)
  await leaves(page, 'span', t => span('Click', 'ui.interaction.click', {
    'browser.web_vital.inp.value': 216, 'browser.web_vital.inp.input_delay': 0.20000004768371582,
    'browser.web_vital.inp.target': t('div.cmd-chip[aria-label="Commander damage from Quibble "Q" Lee: 3"] > span.cmd-v', 'div.cmd-chip > span.cmd-v'),
  }))
  await leaves(page, 'span', t => span('Layout shift', 'ui.webvital.cls', {
    'browser.web_vital.cls.value': 0.012, 'browser.web_vital.cls.source.1': t('div.seat > div.cmd-map[aria-label="Commander damage to Zorblaxa"]', 'div.seat > div.cmd-map'),
    'browser.web_vital.cls.source.2': 'header.bar > button#rng-open.icon-btn',
  }))
  await leaves(page, 'span', t => span('Largest contentful paint', 'ui.webvital.lcp', {
    'browser.web_vital.lcp.value': 376, 'browser.web_vital.lcp.element': t('button#copy-link.qr-wrap[aria-label="Copy link"] > div#qr.qr > svg[aria-label="Scan to join K7Q-M3X: https://bio.example/#K7QM3X"]', 'button#copy-link.qr-wrap > div#qr.qr > svg'),
  }))
  await leaves(page, 'span', t => span('GET api.scryfall.com', 'http.client', {
    'url.full': t('https://api.scryfall.com/cards/named?exact=wibblefrotz\'s%20(Great)%20Q', 'https://api.scryfall.com/cards/named'), 'url.path': '/cards/named',
    'url.query': t('exact=wibblefrotz%27s%20(Great)%20Q', 'exact=····'), 'http.response.status_code': 200, 'http.response.body.size': 119,
  }))
  await leaves(page, 'span', t => span('Main UI thread blocked', 'ui.long_animation_frame', {
    'browser.script.invoker': 'BUTTON#share.onclick', 'code.file.path': 'https://bio.example/app/menu.js', 'browser.script.source_char_position': 1204,
    'url.full': t('https://bio.example/#K7QM3X', 'https://bio.example/'),
  }))
  // A span of the app's own. Its name is on the spans inside it too, and, when it starts a trace,
  // in the headers of what's sent, which none of the SDK's hooks get to see
  await leaves(page, 'span', t => span(t('open #K7QM3X', 'open #····'), 'app.open', {'sentry.segment.name': t('open #K7QM3X', 'open #····'), room: t('wss://sync.example/room/K7QM3X', 'wss://sync.example/room/····')}),
    t => ({sent_at: '2026-12-24T23:25:36.729Z', trace: {release: 'biorhythm@2026-12-23.000309', trace_id: '88faa9e662c443fe886db1a5b8a875fb', transaction: t('open #K7QM3X', 'open #····')}}))
})

test('logs and metrics leave without names, room codes and searches, and otherwise unharmed', async ({browser}) => {
  const page = await monitored(browser)
  const text = value => ({value, type: 'string'})
  await leaves(page, 'log', t => ({
    level: 'warn', severity_number: 13, timestamp: 1798154734.1567998, trace_id: '6d3551e987a24f13b34bec2969884b00',
    body: `storage full, not saved: ${t('biorhythm:ops:K7QM3X', 'biorhythm:ops:····')} ${JSON.stringify(quotaError(t))}`,
    attributes: {
      'sentry.message.template': text('storage full, not saved: {} {}'), 'sentry.message.parameter.0': text(t('biorhythm:ops:K7QM3X', 'biorhythm:ops:····')),
      'sentry.message.parameter.1': text(JSON.stringify(quotaError(t))), 'sentry.timestamp.sequence': {value: 0, type: 'integer'},
      'user.id': text('9eef5b6308a2db21cab34619'), 'sentry.release': text('biorhythm@2026-12-23.000309'),
    },
  }))
  await leaves(page, 'log', t => ({level: 'info', body: 'room refused', attributes: {'room.error': text('kicked'), 'app.mode': text('player'), where: text(t('{"at":"https://bio.example/#K7QM3X","code":"K7Q-M3X"}', '{"at":"https://bio.example/","code":"····"}'))}}))
  await leaves(page, 'trace_metric', t => ({name: t('wait for #K7QM3X', 'wait for #····'), type: 'distribution', unit: 'millisecond', value: 12.5, attributes: {room: text(t('/room/K7QM3X', '/room/····'))}}))
})

// One text at a time, as an error's message: [as it was, as it leaves (left out: the same)]
async function texts(page, list) {
  const got = await page.evaluate(async all => {
    const out = []
    for (const value of all) out.push((await window.sdk.report('event', {exception: {values: [{type: 'Error', value}]}}))[1][0][1].exception.values[0].value)
    return out
  }, list.map(([was]) => was))
  expect(got).toEqual(list.map(([was, leaves = was]) => leaves))
}

test('a label goes whole, whatever is in the names, and the element can still be told', async ({browser}) => {
  const page = await monitored(browser)
  // Quotes and brackets in a name are in the description as they are
  const names = ['Ben', 'Quibble "Q" Lee', 'Vex] > Wumpus', '"', 'Al"', '"]', '"] > Bob', '"] > bob', '"]bob', '="bob"]', '[title="bob"]', 'a > b#c.d > e', "Ann's [x]", '😀 "]"]', '$&$1']
  await texts(page, names.flatMap(n => [
    [`li.who > button.who-rm[aria-label="Remove ${n}"]`, 'li.who > button.who-rm'],
    [`div#seats > div.seat[title="${n}"] > button.x[aria-label="Turn this seat"][type="button"] > svg`, 'div#seats > div.seat > button.x[type="button"] > svg'],
    [`[HTMLElement: img#mana-W.mana-sym[name="${n}"][alt="${n}"]]`, '[HTMLElement: img#mana-W.mana-sym]'],
  ]))
  // Cut short, or in a log (where the quotes are escaped): then all that follows goes
  await texts(page, [
    ['li.who > button.who-rm[aria-label="Remove Quib', 'li.who > button.who-rm'],
    ['tapped "[HTMLElement: button.who-rm[aria-label=\\"Remove Ben\\"]]"', 'tapped "[HTMLElement: button.who-rm'],
  ])
})

test('a room code goes however it is written, and what only looks like one stays', async ({browser}) => {
  const page = await monitored(browser)
  await texts(page, [
    // As a link, typed in any case and with or without the dash. Old links: 4 letters, ~ and details
    ['https://bio.example/#K7QM3X', 'https://bio.example/'], ['https://bio.example/?a#k7q-m3x', 'https://bio.example/'], ['https://bio.example/#K7QM~a.b/c:1', 'https://bio.example/'],
    ['at /index.html#k7qm3x now', 'at /index.html now'], ['open #K7QM3X, then #k7q-m3x (#K7QM~a.b)', 'open #····, then #···· (#····'],
    // In the sync server's address, and in storage keys
    ["The URL 'wss://sync.example:99999/room/K7QM3X' is invalid.", "The URL 'wss://sync.example:99999/room/····' is invalid."], ['/room/k7qm', '/room/····'],
    ["Setting the value of 'ns-B|biorhythm:called:K7QM' exceeded", "Setting the value of 'ns-B|biorhythm:called:····' exceeded"],
    // As people see it
    ['Game K7Q-M3X is full.', 'Game ···· is full.'], ['{"a":"b\\nK7Q-M3X\\nc"}', '{"a":"b\\n····\\nc"}'], ['K7Q-M3X', '····'],
    // Not codes
    ['button#share'], ['div#game > button#menu'], ['BUTTON#reset.onclick'], ['#document.onclick'], ['dialog#rng-d20 > button#tax0-undo'],
    ['biorhythm@2026-12-23.000309'], ['biorhythm:sentryDevice'], ['88faa9e662c443fe886db1a5b8a875fb-9a9e591eaa49459a-1'], ['2026-12-24T23:25:13.436Z'], ['v5-1798153851000-1234567890123'],
    ['POISON'], ['RETURN to MASTER'], ['QuotaExceededError'], ['Scryfall 404'], ['ABCDEF-123456'],
    ['    at saveNow (https://bio.example/app/store.js:487:6)'], ['saveNow@https://bio.example/app/store.js:487:6'], ['https://browser.sentry-cdn.com/11.25.0/bundle.tracing.logs.metrics.min.js'], ['SCRIPT[src="https://bio.example/app.js"].onload'], [UA],
  ])
})

test("Sentry is told not to record anyone's IP address; phones are counted by a random id", async ({browser}) => {
  const page = await monitored(browser)
  const sent = await page.evaluate(async () => {
    for (const type of ['event', 'span', 'log', 'trace_metric']) await window.sdk.report(type, {name: 'x'})
    return window.sdk.sent.map(e => e[1][0])
  })
  expect(sent.map(([{type}, p]) => [type, (p.sdk?.settings ?? p.ingest_settings).infer_ip])).toEqual([['event', 'never'], ['span', 'never'], ['log', 'never'], ['trace_metric', 'never']])
  // Sessions, one page's or several counted together, lose the address the SDK may have asked for
  const sessions = await page.evaluate(() => {
    const one = {sid: 'a', did: 'b', ipAddress: '{{auto}}'}, many = {aggregates: [], attrs: {release: 'c', ip_address: '{{auto}}'}}
    for (const s of [one, many]) window.sdk.on.beforeSendSession(s)
    return JSON.parse(JSON.stringify([one, many]))
  })
  expect(sessions).toEqual([{sid: 'a', did: 'b'}, {aggregates: [], attrs: {release: 'c'}}])
  // The id is all that's said about the user, and it's the same next time
  const told = () => page.evaluate(() => [window.sdk.options.initialScope.user, localStorage.getItem('biorhythm:sentryDevice')])
  const [user, kept] = await told()
  expect(kept).toMatch(/^[0-9a-f]{24}$/)
  expect(user).toEqual({id: kept})
  expect(sent[0][1].user).toEqual({id: kept})
  await page.reload()
  await page.waitForFunction(() => window.sdk?.options)
  expect(await told()).toEqual([{id: kept}, kept])
  // Options this SDK doesn't have (any more) protect nobody
  expect(await page.evaluate(() => Object.keys(window.sdk.options).filter(k => ['sendDefaultPii', 'beforeSendTransaction'].includes(k)))).toEqual([])
})

test('calls and errors from before the SDK has loaded are cleaned like the rest', async ({browser}) => {
  let arrive
  const page = await monitored(browser, {until: new Promise(r => { arrive = r })})
  // (an error of the page's own is heard here once the page has dealt with it)
  const thrown = page.waitForEvent('pageerror', e => /^thrown/.test(e.message)), rejected = page.waitForEvent('pageerror', e => /^rejected/.test(e.message))
  await page.evaluate(() => {
    window.obs.log('warn', 'early log #K7QM3X', {where: 'https://bio.example/#K7QM3X'})
    window.obs.error(new TypeError('early error /room/K7QM3X'), {el: 'button.who-rm[aria-label="Remove Zorblaxa"]'})
    setTimeout(() => { throw new RangeError('thrown for biorhythm:snap:K7QM3X') })
    Promise.reject(new Error('rejected K7Q-M3X'))
  })
  await thrown
  await rejected
  expect(await page.evaluate(() => !window.sdk)).toBe(true)
  arrive()
  await page.waitForFunction(() => window.sdk?.sent.length >= 4)
  const sent = await page.evaluate(() => window.sdk.sent.map(e => e[1][0][1]).map(p => p.items?.[0] ?? {...p.exception.values[0], extra: p.extra}))
  expect(sent.sort((a, b) => (a.body ?? a.value) < (b.body ?? b.value) ? -1 : 1)).toEqual([
    {type: 'TypeError', value: 'early error /room/····', extra: {el: 'button.who-rm'}},
    {level: 'warn', body: 'early log #····', attributes: {where: 'https://bio.example/'}},
    {type: 'Error', value: 'rejected ····', extra: {early: true}},
    {type: 'RangeError', value: 'thrown for biorhythm:snap:····', extra: {early: true}},
  ])
})

test("cleaning a report leaves the app's own objects alone", async ({browser}) => {
  const page = await monitored(browser)
  // What the app hands over (to obs.log, or to the console) is in the report itself, not a copy
  const mine = await page.evaluate(async () => {
    const mine = {where: 'https://bio.example/#K7QM3X', list: ['biorhythm:ops:K7QM3X']}
    await window.sdk.report('event', {extra: {mine}, breadcrumbs: [{category: 'console', message: 'x', data: {arguments: [mine], url: '/#K7QM3X'}}]})
    window.obs.log('info', 'x', {mine})
    window.obs.span('x', {mine}, () => 1)
    return mine
  })
  expect(mine).toEqual({where: 'https://bio.example/#K7QM3X', list: ['biorhythm:ops:K7QM3X']})
})

test('a list given to obs.log arrives cleaned, whatever is in it', async ({browser}) => {
  const page = await monitored(browser)
  // (one that can't be sent would take the logs and spans waiting with it along)
  const got = await page.evaluate(() => {
    const itself = {code: 'K7Q-M3X'}
    itself.again = itself
    window.obs.log('warn', 'a list', {list: [itself, itself, new URL('https://bio.example/?a#K7QM3X'), new Date(0), {toJSON: () => '/room/K7QM3X'}, null, 5, [['#K7QM3X']]]})
    return window.sdk.sent[0]?.[1][0][1].items[0].attributes.list
  })
  expect(got).toEqual([{code: '····', again: '[Circular ~]'}, {code: '····', again: '[Circular ~]'}, 'https://bio.example/', '1970-01-01T00:00:00.000Z', '/room/····', null, 5, [['#····']]])
})
