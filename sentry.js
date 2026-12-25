// Sentry: errors, logs and tracing for the live site. Loaded before app.js (a plain script, so
// it also sees errors from the app's module loading).
//
// - Only on a real site. Local servers, the demo (?demo) and the automated tests (?testroom)
//   send nothing and never load the SDK; add ?sentry to a local URL to try it out.
// - No personal data: Sentry is told not to record the sender's IP address, and everything sent
//   is cleaned on its way out (hide, below) of player names, what was typed in the commander
//   search, and the room code (the #CODE in the address, all anyone needs to join a game).
// - Users are counted by a random id this browser makes up for itself (DEVICE_KEY), kept only
//   in its own storage: not the game's player id, a name, a room or anything else about it.
// - release: the commit that shipped the page (release.js, stamped at each commit).
// - window.obs is what the app uses: obs.log(level, message, attrs), obs.error(err, attrs),
//   obs.span(name, attrs, fn). All three are safe no-ops when Sentry is off or blocked.
(() => {
  const DSN = 'https://adc9b61d8869a47e7ea14df3631eca21@o349958.ingest.us.sentry.io/4512573871882240'
  // (Another version may collect more, or rename its options: see what it really sends before changing it)
  const SDK = 'https://browser.sentry-cdn.com/11.25.0/bundle.tracing.logs.metrics.min.js'
  const SDK_HASH = 'sha384-LrnETxaRxQGihhf19ERGlIDQ50MFaqoL87LmiOrgG17+z5w8mFnJ5U3mem6fsqjO'

  const q = new URLSearchParams(location.search)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) || /\.(localhost|test)$/.test(location.hostname)
  const on = !q.has('demo') && !q.has('testroom') && (!local || q.has('sentry'))

  // Until the SDK has loaded, calls wait here (at most a few hundred)
  const waiting = []
  const later = (...call) => { if (on && waiting.length < 300) waiting.push(call) }
  // Takes what mustn't leave the phone out of a piece of text. (Most have none of the characters
  // tested for first: a page's spans are thousands of short texts, and this keeps them quick.)
  const hide = s => !/[[#:=/-]/.test(s) ? s : s
    // The SDK describes an element with its label: button.who-rm[aria-label="Remove Ben"]. Its tag,
    // id and classes are enough. A name's own quotes aren't escaped, so the label ends at the first
    // "] with nothing but whole attributes after it.
    .replace(/\[(?:aria-label|name|title|alt)=\\*"[^]*?(?:"\](?=(?:[^"]*\[[a-z-]+="[^"]*"\])*[^"]*$)|$)/g, '')
    // Addresses, whole or from the last / on, end at the ? or #: the search is there in Scryfall's
    // (which also come as the query alone), the code in ours
    .replace(/(?:(?:https?|wss?):\/\/|\/[\w.-]*[?#])[^\s"<>\\]*/g, a => a.split(/[?#]/)[0])
    .replace(/(^|[?&])(q|exact|fuzzy)=[^\s&"<>\\]*/g, '$1$2=····')
    // The code in the sync server's address, and at the end of a storage key
    .replace(/(\/room\/|biorhythm:\w+:)[\w~-]+/g, '$1····')
    // #CODE, typed in any case and with or without the dash (old links may add ~ and relay
    // details). An element's id isn't one: its tag is right in front of the # (button#menu).
    .replace(/(^|[^\w-])#[A-Za-z0-9]{3}-?[A-Za-z0-9]{1,3}(?:~[^\s"<>\\]*|(?![\w-]))/g, '$1#····')
    // The code the way people see it: K7Q-M3X
    .replace(/(^|[^\w-]|\\[nrt])[A-HJKMNP-Z2-9]{3}-[A-HJKMNP-Z2-9]{3}(?![\w-])/g, '$1····')
  // A cleaned copy of a report, names of fields included (a copy: the SDK and the app go on using
  // what's in it). A list given to obs.log or obs.span is in it just as it was given: it may hold
  // itself (up: everything around o), and dates and addresses, which toJSON turns into text.
  const clean = (o, up = []) => {
    if (!o || typeof o !== 'object') return typeof o === 'string' ? hide(o) : o
    if (up.includes(o)) return '[Circular ~]'
    const each = v => clean(v, [...up, o])
    return typeof o.toJSON === 'function' ? each(o.toJSON()) : Array.isArray(o) ? o.map(each)
      : Object.fromEntries(Object.entries(o).map(([k, v]) => [hide(k), each(v)]))
  }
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
      initialScope: {user: device() ? {id: device()} : {}},
      // What the SDK may add by itself. With userInfo on (its default), every report asks Sentry to
      // record the sender's IP address. Of the headers only the browser's name is kept (some bugs
      // happen in one browser only).
      dataCollection: {
        userInfo: false, cookies: false, httpBodies: [], urlQueryParams: false,
        httpHeaders: {request: {allow: ['user-agent']}, response: false},
      },
      integrations: [
        Sentry.browserTracingIntegration(),
        // The app reports its own failures with console.warn / console.error: keep those as logs
        Sentry.consoleLoggingIntegration({levels: ['warn', 'error']}),
      ],
      tracesSampleRate: 1.0,
      // Never add tracing headers to other servers' requests (Scryfall; the sync server is a WebSocket)
      tracePropagationTargets: [],
      enableLogs: true,
      // Errors, spans, logs, metrics and sessions all leave through here. (The SDK's before… hooks
      // each see only one kind, and not all of it.)
      transport: options => {
        const real = Sentry.makeFetchTransport(options)
        return {...real, send: envelope => real.send(clean(envelope))}
      },
    })
    // Sessions (crash-free rates per release): userInfo off keeps the sender's IP address out of
    // them too, and this takes it out again should another SDK version put it back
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
