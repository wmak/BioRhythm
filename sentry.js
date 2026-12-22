// Sentry: errors, logs and tracing for the live site. Loaded before app.js (a plain script, so
// it also sees errors from the app's module loading).
//
// - Only on a real site. Local servers, the demo (?demo) and the automated tests (?testroom)
//   send nothing and never load the SDK; add ?sentry to a local URL to try it out.
// - No personal data: no IP-based user, no player names, and the room code (the #CODE in the
//   address, which is all anyone needs to join a game) is stripped from everything sent.
// - Users are counted by a random id this browser makes up for itself (DEVICE_KEY), kept only
//   in its own storage: not the game's player id, a name, a room or anything else about it.
// - release: the commit that shipped the page (release.js, stamped at each commit).
// - window.obs is what the app uses: obs.log(level, message, attrs), obs.error(err, attrs),
//   obs.span(name, attrs, fn). All three are safe no-ops when Sentry is off or blocked.
(() => {
  const DSN = 'https://adc9b61d8869a47e7ea14df3631eca21@o349958.ingest.us.sentry.io/4512573871882240'
  const SDK = 'https://browser.sentry-cdn.com/11.25.0/bundle.tracing.logs.metrics.min.js'
  const SDK_HASH = 'sha384-LrnETxaRxQGihhf19ERGlIDQ50MFaqoL87LmiOrgG17+z5w8mFnJ5U3mem6fsqjO'

  const q = new URLSearchParams(location.search)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) || /\.(localhost|test)$/.test(location.hostname)
  const on = !q.has('demo') && !q.has('testroom') && (!local || q.has('sentry'))

  // Until the SDK has loaded, calls wait here (at most a few hundred)
  const waiting = []
  const later = (...call) => { if (on && waiting.length < 300) waiting.push(call) }
  // The code appears as #CODE in addresses, typed in any case and with or without the dash
  // (K7Q-M3X; old links may add ~ and relay details), and as /room/CODE in the sync server's address
  const noCode = s => typeof s === 'string' ? s.replace(/#[A-Za-z0-9]{3}-?[A-Za-z0-9]{1,5}(~[\w-]*)?(?![\w-])/g, '#····').replace(/\/room\/[A-Za-z0-9]{4,8}\b/g, '/room/····') : s
  let S = null
  const api = {
    log: (level, message, attrs = {}) => S ? (S.logger[level] ?? S.logger.info).call(S.logger, message, attrs) : later('log', level, message, attrs),
    error: (err, attrs = {}) => S ? S.captureException(err, {extra: attrs}) : later('error', err, attrs),
    // Times fn (sync or async) as a span and returns what it returns
    span: (name, attrs, fn) => S ? S.startSpan({name, op: attrs?.op ?? 'function', attributes: attrs}, fn) : fn(),
  }
  // blocked: Sentry is on here but an ad blocker stops it (the home page says so; 'obs-blocked'
  // is dispatched on window when that's found out)
  window.obs = {enabled: on, blocked: false, ...api}
  if (!on) return
  const blockedNow = () => {
    if (window.obs.blocked || navigator.onLine === false) return // offline isn't an ad blocker
    window.obs.blocked = true
    dispatchEvent(new Event('obs-blocked'))
  }

  // Errors that happen before the SDK arrives
  const early = e => later('error', e.error ?? e.reason ?? new Error(String(e.message ?? 'unknown error')), {early: true})
  addEventListener('error', early)
  addEventListener('unhandledrejection', early)

  // Strip the room code from every text value in an object (two levels deep covers spans,
  // logs and their attributes, whichever shape the SDK uses)
  const clean = (o, depth = 2) => {
    if (!o || typeof o !== 'object') return o
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === 'string') o[k] = noCode(v)
      else if (depth > 0 && v && typeof v === 'object') clean(v, depth - 1)
    }
    return o
  }
  const scrub = event => {
    clean(event.request); clean(event.contexts, 3); clean(event.extra); clean(event.tags)
    if (event.transaction) event.transaction = noCode(event.transaction)
    for (const span of event.spans ?? []) clean(span)
    return event
  }

  // This browser's own random id, made the first time Sentry runs here (none if storage is off)
  const DEVICE_KEY = 'biorhythm:sentryDevice'
  const device = () => {
    try {
      let id = localStorage.getItem(DEVICE_KEY)
      if (!/^[0-9a-f]{24}$/.test(id ?? '')) {
        id = [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('')
        localStorage.setItem(DEVICE_KEY, id)
      }
      return id
    } catch { return null }
  }

  const tag = document.createElement('script')
  tag.src = SDK
  tag.integrity = SDK_HASH
  tag.crossOrigin = 'anonymous'
  tag.onload = () => {
    const Sentry = window.Sentry
    if (!Sentry) { blockedNow(); return } // some blockers swap the script for an empty one
    Sentry.init({
      dsn: DSN,
      environment: local ? 'development' : 'production',
      ...(typeof self.RELEASE === 'string' ? {release: self.RELEASE} : {}),
      // (ip_address null: without it the SDK asks Sentry to fill in the sender's address on
      // sessions, even with sendDefaultPii off)
      initialScope: {user: {...(device() ? {id: device()} : {}), ip_address: null}},
      sendDefaultPii: false,
      integrations: [
        Sentry.browserTracingIntegration(),
        // The app reports its own failures with console.warn / console.error: keep those as logs
        Sentry.consoleLoggingIntegration({levels: ['warn', 'error']}),
      ],
      tracesSampleRate: 1.0,
      // Never add tracing headers to other servers' requests (Scryfall; the sync server is a WebSocket)
      tracePropagationTargets: [],
      enableLogs: true,
      beforeSend: scrub,
      beforeSendTransaction: scrub,
      beforeSendSpan: span => clean(span, 3),
      beforeSendLog: log => clean(log, 3),
      beforeBreadcrumb: b => {
        if (b.message) b.message = noCode(b.message)
        for (const k of ['from', 'to', 'url']) if (b.data?.[k]) b.data[k] = noCode(b.data[k])
        return b
      },
    })
    // Sessions (crash-free rates per release) go without the request to record the sender's
    // address: the SDK adds it to every session, whatever sendDefaultPii says (this runs after it)
    Sentry.getClient()?.on?.('beforeSendSession', session => {
      if ('aggregates' in session) { if (session.attrs) delete session.attrs.ip_address } else session.ipAddress = undefined
    })
    removeEventListener('error', early)
    removeEventListener('unhandledrejection', early)
    S = Sentry
    for (const [kind, ...args] of waiting.splice(0)) api[kind](...args)
    // Many blockers let the script load but stop the reports. One tiny request to where reports go
    // (no-cors, no body, sends nothing) fails outright when a blocker stops it.
    const dsn = new URL(DSN)
    fetch(`${dsn.origin}/api${dsn.pathname}/envelope/`, {method: 'HEAD', mode: 'no-cors', cache: 'no-store', credentials: 'omit'}).catch(blockedNow)
  }
  // Blocked (e.g. by an ad blocker): the game carries on without it
  tag.onerror = () => { waiting.length = 0; blockedNow() }
  document.head.append(tag)
})()
