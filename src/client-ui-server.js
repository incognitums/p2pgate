'use strict'

// Client-side PWA: scan a share QR (or paste a link) and start the tunnel that
// the local p2pgate client process owns. The browser never speaks HyperDHT; it
// only talks to this server on 127.0.0.1.

const http = require('node:http')
const { ICON, ICON_192, ICON_512, makeManifest, makeServiceWorker } = require('./pwa-assets')
const { loadOrCreateToken, readJsonBody, safeEqual, tokenFrom } = require('./ui-http')

const CLIENT_HTML = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>p2pgate client</title>
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<meta name="theme-color" content="#0b1220">
<style>
:root{color-scheme:dark;--bg:#0b1220;--card:#121b2e;--line:#22304d;--fg:#e8eefc;--muted:#93a4c4;--ok:#22c55e;--warn:#f59e0b;--err:#f87171}
*{box-sizing:border-box}
body{margin:0;font:16px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--fg);padding:1rem;padding-bottom:calc(1rem + env(safe-area-inset-bottom))}
header{display:flex;align-items:center;gap:.6rem;margin-bottom:1rem}
h1{font-size:1.1rem;margin:0}
.badge{margin-left:auto;font-size:.8rem;color:var(--muted)}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:.9rem}
.card+.card{margin-top:.75rem}
.card h2{font-size:.75rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:0 0 .45rem;font-weight:600}
.big{font-size:1.5rem;font-variant-numeric:tabular-nums;word-break:break-word}
.muted{color:var(--muted)}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.9rem;word-break:break-all;margin-top:.5rem;color:var(--muted)}
.row{display:flex;justify-content:space-between;align-items:center;gap:.5rem;padding:.3rem 0;border-bottom:1px solid var(--line)}
.row:last-child{border-bottom:0}
button,.btn{font:inherit;background:#2563eb;color:#fff;border:0;border-radius:10px;padding:.7rem .95rem;-webkit-tap-highlight-color:transparent;touch-action:manipulation;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:.4rem;min-height:46px}
button:active,.btn:active{filter:brightness(.88)}
button:disabled{opacity:.6}
button.ghost,.btn.ghost{background:#334155}
button.wide,.btn.wide{width:100%}
.actions{display:grid;grid-template-columns:1fr 1fr;gap:.5rem;margin-top:.7rem}
.actions .wide{grid-column:1 / -1}
textarea{font:inherit;background:#0e1627;color:var(--fg);border:1px solid var(--line);border-radius:10px;padding:.6rem;width:100%;min-height:5.5rem;resize:vertical}
video{width:100%;border-radius:12px;background:#000;margin-top:.6rem;aspect-ratio:3/4;object-fit:cover}
.hidden{display:none}
.steps{color:var(--muted);font-size:.9rem;margin:.2rem 0 0}
.login{max-width:420px;margin:12vh auto}
.login p{color:var(--muted);font-size:.9rem}
.login input{font:inherit;background:#0e1627;color:var(--fg);border:1px solid var(--line);border-radius:10px;padding:.6rem;width:100%}
#scan-status,#link-status,#ready-status{min-height:1.2rem;font-size:.88rem;margin-top:.5rem}
.err{color:var(--err)}
.ok{color:var(--ok)}
details{margin-top:.75rem}
summary{cursor:pointer;color:var(--muted);font-size:.9rem}
.pill{display:inline-block;padding:.1rem .5rem;border-radius:999px;background:#1b2a44;color:var(--muted);font-size:.75rem}
.progress{display:flex;align-items:center;gap:.5rem;margin:-.35rem 0 .85rem;padding:.55rem .7rem;border-radius:10px;background:#16233b;border:1px solid var(--line);font-size:.9rem;color:var(--fg)}
.progress.hidden{display:none}
.spinner{flex:0 0 auto;width:14px;height:14px;border:2px solid rgba(232,238,252,.25);border-top-color:#60a5fa;border-radius:50%;animation:spin .8s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
.btn[aria-disabled="true"]{opacity:.55;pointer-events:none}
#viewer{position:fixed;inset:0;z-index:60;display:flex;flex-direction:column;background:var(--bg)}
#viewer.hidden{display:none}
.viewer-bar{display:flex;align-items:center;gap:.5rem;padding:.5rem .6rem;padding-top:calc(.5rem + env(safe-area-inset-top));background:var(--card);border-bottom:1px solid var(--line)}
.viewer-bar button,.viewer-bar .btn{min-height:40px;padding:.4rem .7rem;font-size:.9rem;flex:0 0 auto}
.viewer-url{flex:1 1 auto;min-width:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.72rem;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#frame{flex:1 1 auto;width:100%;border:0;background:transparent}
.viewer-loading{position:absolute;left:0;right:0;bottom:0;top:52px;display:flex;align-items:center;justify-content:center;gap:.5rem;background:var(--bg);color:var(--muted);font-size:.9rem}
.viewer-loading.hidden{display:none}
</style></head><body>
<header><h1>p2pgate</h1><span class="badge" id="mode">client</span></header>
<div id="progress" class="progress hidden"><span class="spinner"></span><span id="progress-text"></span></div>
<main id="app" class="hidden">
  <section class="card" id="idle">
    <h2>Connect to a share</h2>
    <p class="steps">Point the camera at the QR shown on the other device. If the tunnel is an SSH service, connect with the command shown after connecting.</p>
    <button id="scan" class="wide">Scan QR</button>
    <video id="cam" playsinline muted autoplay class="hidden"></video>
    <div id="scan-status" class="muted"></div>
    <button id="reconnect-idle" class="ghost wide hidden" style="margin-top:.6rem">Reconnect to the last share</button>
    <details>
      <summary>or paste a link</summary>
      <textarea id="link" spellcheck="false" autocapitalize="off" placeholder="p2pgate share 8022&#10;p2pgate://..."></textarea>
      <button id="connect" class="wide" style="margin-top:.5rem">Connect</button>
      <div id="link-status" class="muted"></div>
    </details>
  </section>
  <section class="hidden" id="ready">
    <div class="card">
      <h2>Connected</h2>
      <div class="big" id="target">—</div>
      <div class="muted" id="detail"></div>
      <div class="actions">
        <a id="open" class="btn wide" rel="noopener">Open files</a>
        <button id="reconnect" class="ghost wide hidden">Reconnect</button>
        <button id="copy-ssh" class="ghost">Copy ssh command</button>
        <button id="rescan" class="ghost">Scan another</button>
        <button id="disconnect" class="ghost wide">Disconnect</button>
      </div>
      <div id="ssh-hint" class="mono"></div>
      <div id="ready-status" class="muted"></div>
    </div>
  </section>
</main>
<section id="viewer" class="hidden">
  <div class="viewer-bar">
    <button id="viewer-back" class="ghost">← Back</button>
    <span id="viewer-url" class="viewer-url"></span>
    <button id="viewer-reload" class="ghost" aria-label="reload">↻</button>
    <a id="viewer-open" class="btn ghost" target="_blank" rel="noopener" aria-label="open in tab">⤢</a>
  </div>
  <iframe id="frame" title="shared content"></iframe>
  <div id="viewer-loading" class="viewer-loading hidden"><span class="spinner"></span> loading…</div>
</section>
<section id="login" class="login hidden">
  <div class="card">
    <h2>Control token</h2>
    <p>Paste the token printed next to the UI URL on the device running <code>p2pgate connect --ui</code>.</p>
    <input id="token" type="password" autocomplete="off" spellcheck="false" placeholder="token">
    <p><button id="save">Connect</button></p>
    <p id="error" class="err hidden"></p>
  </div>
</section>
<script src="/app.js"></script>
</body></html>`

const CLIENT_JS = `'use strict'
const KEY = 'p2pgate.client.token'
let token = null
let timer = null
let stream = null
let scanning = false
let lastStatus = null
let viewerOpen = false
let autoOpenedPort = null

function el (id) { return document.getElementById(id) }
function esc (value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
}
function ago (ms) {
  const s = Math.max(0, Math.floor(Number(ms) / 1000))
  if (s < 60) return s + 's'
  const m = Math.floor(s / 60)
  if (m < 60) return m + 'm'
  const h = Math.floor(m / 60)
  return h + 'h ' + (m % 60) + 'm'
}
function readHashToken () {
  const match = location.hash.match(/[#&]t=([0-9a-f]{8,128})/)
  return match ? match[1] : null
}
function show (id, visible) {
  const node = el(id)
  if (!node) return
  const isHidden = node.classList.contains('hidden')
  if (visible !== isHidden) return
  node.classList.toggle('hidden', !visible)
}
function setText (id, value, className) {
  const node = el(id)
  if (!node) return
  const text = String(value == null ? '' : value)
  if (node.textContent !== text) node.textContent = text
  node.className = className || ''
}

async function api (path, options) {
  const res = await fetch(path, {
    method: (options && options.method) || 'GET',
    headers: Object.assign({ authorization: 'Bearer ' + token }, (options && options.headers) || {}),
    body: options && options.body,
    cache: 'no-store'
  })
  if (res.status === 401) throw new Error('unauthorized')
  return res.json().catch(() => ({ ok: false, error: { message: 'bad response' } }))
}
function apiPost (path, payload) {
  return api(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-p2pgate-ui': '1' },
    body: JSON.stringify(payload || {})
  })
}

function showProgress (text, tone) {
  const node = el('progress')
  if (!node) return
  if (!text) {
    node.classList.add('hidden')
    return
  }
  const label = el('progress-text')
  if (label && label.textContent !== text) label.textContent = text
  node.style.borderColor = tone === 'error' ? '#7f1d1d' : tone === 'warn' ? '#78350f' : ''
  node.classList.remove('hidden')
}

function remainingMinutes (expiresAt) {
  if (!Number.isFinite(expiresAt)) return null
  return Math.max(0, Math.round((expiresAt - Date.now()) / 60000))
}

function render (status) {
  if (!status) return
  lastStatus = status
  const live = status.state === 'ready' || status.state === 'unreachable'
  if (!viewerOpen) {
    show('idle', !live)
    show('ready', live)
  }
  const mode = el('mode')
  if (mode) mode.textContent = 'client · ' + status.state

  const left = remainingMinutes(status.expiresAt)
  const leftText = left === null ? '' : (left === 0 ? ' · expired' : ' · ' + left + 'm left')

  if (live) {
    const live = status.kind === 'http' || status.kind === 'unknown'
    show('open', status.state !== 'unreachable' && (live || status.kind === null))
    setText('target', 'port ' + status.port)
    setText('detail', (status.target ? 'target ' + status.target + ' · ' : '') +
      'remote ' + status.remotePort + ' · ' + status.mode + ' · up ' + ago(status.uptimeMs) + leftText)
    const open = el('open')
    if (status.kind === null) {
      open.textContent = 'Open files'
      open.setAttribute('aria-disabled', 'true')
    } else {
      open.removeAttribute('aria-disabled')
      const isFiles = status.target === 'files'
      open.setAttribute('data-url', status.openUrl || ('http://127.0.0.1:' + status.port + '/'))
      if (open.textContent !== (isFiles ? 'Open files' : 'Open in browser')) {
        open.textContent = isFiles ? 'Open files' : 'Open in browser'
      }
    }

    show('reconnect', status.reconnectable === true)
    show('reconnect-idle', false)

    if (status.state === 'unreachable') {
      showProgress(status.error && status.error.message
        ? status.error.message
        : 'connection lost', 'error')
    } else if (left === 0) {
      showProgress('this share has expired — scan a new QR', 'warn')
    } else {
      showProgress(status.kind === null ? 'Connected — waiting for the shared service to answer…' : '')
    }

    setText('ssh-hint', status.kind === 'ssh' ? 'ssh -p ' + status.port + ' localhost' : '')
    setText('ready-status', status.state === 'unreachable'
      ? 'the tunnel is no longer answering'
      : status.kind === null
        ? 'this can take a few seconds'
        : status.kind === 'unknown'
          ? 'no web/ssh answer — the shared service may be down or not HTTP'
          : status.activeConnections + ' active connection' +
            (status.activeConnections === 1 ? '' : 's') + (status.muxActive ? ' · mux' : ''))
    return
  }

  showProgress('')
  show('reconnect', false)
  show('reconnect-idle', status.reconnectable === true)
  setText('ssh-hint', '')
  setText('ready-status', '')

  if (status.error && status.error.message) {
    setText('link-status', status.error.message, 'err')
  } else {
    setText('link-status', '', '')
  }
}

async function tick () {
  try {
    const result = await api('/api/status')
    const login = el('login')
    const app = el('app')
    if (!login.classList.contains('hidden')) login.classList.add('hidden')
    if (app.classList.contains('hidden')) app.classList.remove('hidden')
    if (lastStatus && lastStatus.state === 'ready' && result.status && result.status.state !== 'ready') {
      stopScan()
      if (viewerOpen) hideViewer()
    }    render(result.status)
    maybeAutoOpen(result.status)
  } catch (err) {
    if (err.message === 'unauthorized') showLogin()
  }
}

function showLogin () {
  hideViewer()
  el('login').classList.remove('hidden')
  el('app').classList.add('hidden')
  if (timer) { clearInterval(timer); timer = null }
}

// File/HTTP shares are shown inside the app (iframe) so there is always a Back
// button: the browser's own back is hidden in Chrome's overflow menu and the X
// closes the whole tab.
function openViewer (url) {
  const frame = el('frame')
  const loading = el('viewer-loading')
  frame.onload = () => { if (loading) loading.classList.add('hidden') }
  if (loading) loading.classList.remove('hidden')
  if (frame.getAttribute('src') !== url) frame.setAttribute('src', url)
  el('viewer-url').textContent = url.replace(/^https?:[/][/]/, '').split('/')[0]
  el('viewer-open').setAttribute('href', url + '#back=' + encodeURIComponent(location.origin + '/'))
  viewerOpen = true
  el('viewer').classList.remove('hidden')
  show('idle', false)
  show('ready', false)
  try { history.pushState({ p2pgateViewer: true }, '') } catch {}
}

function hideViewer () {
  if (!viewerOpen) return
  viewerOpen = false
  el('viewer').classList.add('hidden')
  el('frame').removeAttribute('src')
  if (lastStatus) render(lastStatus)
}

function maybeAutoOpen (status) {
  if (!status || status.state !== 'ready' || !status.openUrl) return
  // A target named "files" is a p2pgate folder share: open it right away instead
  // of waiting for the probe (the first tunnel connection can take seconds).
  const isFileShare = status.target === 'files'
  if (!isFileShare && status.kind !== 'http') return
  if (autoOpenedPort === status.port) return
  autoOpenedPort = status.port
  openViewer(status.openUrl)
}

async function connect (link) {
  showProgress('Connecting to the share…')
  setText('link-status', '', '')
  setText('scan-status', '', '')
  const scanButton = el('scan')
  const connectButton = el('connect')
  if (scanButton) scanButton.disabled = true
  if (connectButton) connectButton.disabled = true

  let result
  try {
    result = await apiPost('/api/connect', { link })
  } catch (err) {
    showProgress('')
    setText('link-status', err.message, 'err')
    return
  } finally {
    if (scanButton) scanButton.disabled = false
    if (connectButton) connectButton.disabled = false
  }

  if (!result.ok) {
    showProgress('')
    setText('link-status', (result.error && result.error.message) || 'connect failed', 'err')
    return
  }

  autoOpenedPort = null
  render(result.status)
  maybeAutoOpen(result.status)
  tick()
}

function stopScan () {
  scanning = false
  if (stream) {
    for (const track of stream.getTracks()) track.stop()
    stream = null
  }
  const video = el('cam')
  if (video) { video.srcObject = null; video.classList.add('hidden') }
  const button = el('scan')
  if (button) button.textContent = 'Scan QR'
}

async function startScan () {
  if (scanning) { stopScan(); return }

  if (!('BarcodeDetector' in window)) {
    setText('scan-status', 'This browser has no QR scanner API. Open "or paste a link" and paste it instead.', 'err')
    return
  }

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false
    })
  } catch (err) {
    setText('scan-status', 'Camera unavailable: ' + (err && err.message ? err.message : 'permission denied'), 'err')
    return
  }

  const video = el('cam')
  video.srcObject = stream
  video.classList.remove('hidden')
  try { await video.play() } catch {}

  const button = el('scan')
  if (button) button.textContent = 'Stop camera'
  setText('scan-status', 'looking for a QR code…', 'muted')
  scanning = true

  let detector
  try {
    detector = new BarcodeDetector({ formats: ['qr_code'] })
  } catch {
    detector = new BarcodeDetector()
  }

  const loop = async () => {
    if (!scanning) return
    try {
      const codes = await detector.detect(video)
      const hit = codes && codes.length > 0 ? codes[0] : null
      if (hit && hit.rawValue) {
        stopScan()
        setText('scan-status', 'QR found', 'ok')
        await connect(hit.rawValue)
        return
      }
    } catch {
      // Ignore transient detector errors and keep looking.
    }
    setTimeout(loop, 350)
  }
  loop()
}

el('scan').addEventListener('click', startScan)

el('connect').addEventListener('click', async () => {
  const value = el('link').value.trim()
  if (!value) { setText('link-status', 'paste a p2pgate link first', 'err'); return }
  await connect(value)
})

el('rescan').addEventListener('click', async () => {
  hideViewer()
  try {
    const result = await apiPost('/api/disconnect', {})
    if (result && result.ok) render(result.status)
  } catch {}
  autoOpenedPort = null
  await startScan()
})

el('disconnect').addEventListener('click', async () => {
  hideViewer()
  autoOpenedPort = null
  const result = await apiPost('/api/disconnect', {})
  if (result && result.ok) render(result.status)
})

el('open').addEventListener('click', (event) => {
  event.preventDefault()
  const url = el('open').getAttribute('data-url')
  if (url) openViewer(url)
})

async function doReconnect () {
  hideViewer()
  showProgress('Reconnecting…')
  let result
  try {
    result = await apiPost('/api/reconnect', {})
  } catch (err) {
    showProgress('')
    setText('link-status', err.message, 'err')
    return
  }
  if (!result.ok) {
    showProgress('')
    setText('link-status', (result.error && result.error.message) || 'reconnect failed', 'err')
    return
  }
  autoOpenedPort = null
  render(result.status)
  maybeAutoOpen(result.status)
  tick()
}

el('reconnect').addEventListener('click', doReconnect)
el('reconnect-idle').addEventListener('click', doReconnect)

el('viewer-back').addEventListener('click', () => {
  hideViewer()
})

el('viewer-reload').addEventListener('click', () => {
  const frame = el('frame')
  const url = frame.getAttribute('src')
  if (!url) return
  frame.setAttribute('src', 'about:blank')
  setTimeout(() => frame.setAttribute('src', url), 50)
})

window.addEventListener('popstate', () => {
  if (viewerOpen) hideViewer()
})

el('copy-ssh').addEventListener('click', async () => {
  if (!lastStatus || !lastStatus.port) return
  const command = 'ssh -p ' + lastStatus.port + ' localhost'
  try {
    await navigator.clipboard.writeText(command)
    setText('ready-status', 'copied: ' + command, 'ok')
  } catch {
    setText('ready-status', command, 'muted')
  }
})

el('save').addEventListener('click', () => {
  const value = el('token').value.trim()
  if (!/^[0-9a-f]{8,128}$/.test(value)) {
    el('error').textContent = 'token looks invalid'
    el('error').classList.remove('hidden')
    return
  }
  token = value
  localStorage.setItem(KEY, value)
  el('error').classList.add('hidden')
  history.replaceState(null, '', '/')
  start()
})

function start () {
  token = localStorage.getItem(KEY)
  if (!token) { showLogin(); return }
  tick().then(() => {
    if (!timer) timer = setInterval(tick, 1500)
  })
}

const fromHash = readHashToken()
if (fromHash) {
  localStorage.setItem(KEY, fromHash)
  history.replaceState(null, '', '/')
}

// NOTE: the auto-open marker in sessionStorage is intentionally not cleared on
// load; that is what stops a forward bounce after pressing Back.

start()
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {})
`

const CLIENT_MANIFEST = makeManifest({
  name: 'p2pgate client',
  description: 'p2pgate client — scan a share QR to open a tunnel'
})

const CLIENT_SW = makeServiceWorker({
  cache: 'p2pgate-client-v1',
  shell: ['/', '/app.js', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png']
})

function jsonResponse(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store'
  })
  res.end(payload)
}

async function startClientUiServer(options = {}) {
  const port = Number.isInteger(options.port) ? options.port : 0
  const controller = options.controller
  const log = typeof options.log === 'function' ? options.log : () => {}

  if (!controller || typeof controller.connect !== 'function') {
    throw new Error('a client controller is required')
  }

  const token = loadOrCreateToken(options.tokenPath)
  let busy = false

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1')
      const pathname = url.pathname
      const authed = safeEqual(tokenFrom(req) || '', token)

      if (pathname === '/api/status') {
        if (!authed) return jsonResponse(res, 401, { ok: false, error: { code: 'UNAUTHORIZED' } })
        return jsonResponse(res, 200, { ok: true, status: controller.status() })
      }

      if (pathname === '/api/connect' || pathname === '/api/disconnect' || pathname === '/api/reconnect') {
        if (req.method !== 'POST') {
          res.writeHead(405, { allow: 'POST' })
          return res.end()
        }
        if (req.headers['x-p2pgate-ui'] !== '1') {
          return jsonResponse(res, 403, { ok: false, error: { code: 'FORBIDDEN' } })
        }
        if (!authed) return jsonResponse(res, 401, { ok: false, error: { code: 'UNAUTHORIZED' } })
        if (busy) {
          return jsonResponse(res, 409, {
            ok: false,
            error: { code: 'CLIENT_BUSY', message: 'another connection is starting' }
          })
        }

        if (pathname === '/api/disconnect') {
          const status = await controller.disconnect()
          return jsonResponse(res, 200, { ok: true, status })
        }

        if (pathname === '/api/reconnect') {
          busy = true
          try {
            const status = await controller.reconnect()
            return jsonResponse(res, 200, { ok: true, status })
          } catch (err) {
            return jsonResponse(res, 400, {
              ok: false,
              error: {
                code: (err && err.code) || 'RECONNECT_FAILED',
                message: (err && err.message) || 'reconnect failed'
              }
            })
          } finally {
            busy = false
          }
        }

        let body
        try {
          body = await readJsonBody(req, 8192)
        } catch {
          return jsonResponse(res, 400, { ok: false, error: { code: 'BAD_REQUEST' } })
        }

        const link = body && typeof body.link === 'string' ? body.link : ''
        if (link.trim() === '') {
          return jsonResponse(res, 400, {
            ok: false,
            error: { code: 'LINK_REQUIRED', message: 'paste a p2pgate share link' }
          })
        }

        busy = true
        try {
          const status = await controller.connect(link)
          log(`client ui connected: ${status.target || 'unknown'} on port ${status.port}`)
          return jsonResponse(res, 200, { ok: true, status })
        } catch (err) {
          return jsonResponse(res, 400, {
            ok: false,
            error: {
              code: (err && err.code) || 'CONNECT_FAILED',
              message: (err && err.message) || 'connect failed'
            }
          })
        } finally {
          busy = false
        }
      }

      const staticFiles = {
        '/': ['text/html; charset=utf-8', CLIENT_HTML],
        '/app.js': ['text/javascript; charset=utf-8', CLIENT_JS],
        '/manifest.webmanifest': ['application/manifest+json; charset=utf-8', CLIENT_MANIFEST],
        '/sw.js': ['text/javascript; charset=utf-8', CLIENT_SW],
        '/icon.svg': ['image/svg+xml', ICON],
        '/icon-192.png': ['image/png', ICON_192],
        '/icon-512.png': ['image/png', ICON_512]
      }

      const entry = staticFiles[pathname]
      if (!entry) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('not found')
        return
      }

      res.writeHead(200, {
        'content-type': entry[0],
        'content-length': Buffer.byteLength(entry[1]),
        'cache-control': pathname === '/sw.js' ? 'no-cache' : 'no-store',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'self'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-src http://127.0.0.1:*",
        'referrer-policy': 'no-referrer'
      })
      res.end(entry[1])
    } catch (err) {
      log(`client ui error: ${err.message}`)
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
        res.end('{"ok":false,"error":{"code":"INTERNAL"}}')
      }
    }
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })

  const address = server.address()

  return {
    port: address.port,
    url: `http://127.0.0.1:${address.port}/`,
    token,
    close: () => new Promise((resolve) => server.close(() => resolve()))
  }
}

module.exports = { startClientUiServer }
