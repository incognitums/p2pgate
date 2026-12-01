'use strict'

// Local web UI (PWA) for a running p2pgate server. Binds 127.0.0.1 only; the token is
// generated per process and printed in the URL fragment, so it is never sent in the
// request line. MVP: read-only status.

const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const zlib = require('node:zlib')
const { timingSafeEqual } = require('node:crypto')

const QR_JS = fs.readFileSync(path.join(__dirname, 'qr.js'), 'utf8')

const APP_HTML = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>p2pgate</title>
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<meta name="theme-color" content="#0b1220">
<style>
:root{color-scheme:dark;--bg:#0b1220;--card:#121b2e;--line:#22304d;--fg:#e8eefc;--muted:#93a4c4;--ok:#22c55e;--warn:#f59e0b}
*{box-sizing:border-box}
body{margin:0;font:16px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--fg);padding:1rem;padding-bottom:calc(1rem + env(safe-area-inset-bottom))}
header{display:flex;align-items:center;gap:.6rem;margin-bottom:1rem}
h1{font-size:1.1rem;margin:0}
.badge{margin-left:auto;font-size:.8rem;color:var(--muted)}
.grid{display:grid;gap:.75rem;grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:.85rem}
.card h2{font-size:.75rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:0 0 .35rem;font-weight:600}
.big{font-size:1.35rem;font-variant-numeric:tabular-nums}
.row{display:flex;justify-content:space-between;align-items:center;gap:.5rem;padding:.3rem 0;border-bottom:1px solid var(--line)}
.row:last-child{border-bottom:0}
.muted{color:var(--muted)}
table{width:100%;border-collapse:collapse;font-size:.85rem}
th,td{text-align:left;padding:.35rem 0;border-bottom:1px solid var(--line);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
th{color:var(--muted);font-weight:600}
.empty{color:var(--muted);padding:.5rem 0}
button{font:inherit;background:#2563eb;color:#fff;border:0;border-radius:10px;padding:.6rem .9rem;-webkit-tap-highlight-color:transparent;touch-action:manipulation;cursor:pointer}
button:active{filter:brightness(.88)}
button:disabled{opacity:.6}
input{font:inherit;background:#0e1627;color:var(--fg);border:1px solid var(--line);border-radius:10px;padding:.6rem;width:100%;-webkit-tap-highlight-color:transparent}
.share-form{display:flex;gap:.5rem;align-items:center;margin-top:.15rem}
.share-form input{width:auto;min-width:0}
.share-form #share-port{flex:1 1 110px;max-width:130px}
.share-form #share-ttl{flex:0 0 84px}
.share-form button{flex:0 0 auto;min-width:96px}
#share-status{min-height:1.15rem;margin:.45rem 0 .1rem;font-size:.85rem}
.share-item{padding:.6rem 0;border-top:1px solid var(--line)}
.share-item:first-child{border-top:0}
.share-meta{display:flex;align-items:center;gap:.5rem;font-size:.92rem;color:var(--muted);margin-bottom:.45rem}
.share-actions{display:grid;grid-template-columns:repeat(4,1fr);gap:.4rem}
.share-actions button{padding:.55rem .3rem;font-size:.85rem;border-radius:10px;min-height:44px;display:flex;align-items:center;justify-content:center}
.share-actions button.ghost{background:#334155}
.qr-box{display:none;background:#fff;width:240px;max-width:72vw;padding:8px;border-radius:10px;margin:.55rem 0}
.qr-box svg{display:block;width:100%;height:auto}
.share-link{margin-top:.45rem;font-size:.72rem;line-height:1.3;word-break:break-all;color:var(--muted)}
.login{max-width:420px;margin:12vh auto}
.login p{color:var(--muted);font-size:.9rem}
.hidden{display:none}
.pill{display:inline-block;padding:.1rem .45rem;border-radius:999px;background:#1b2a44;color:var(--muted);font-size:.75rem}
</style></head><body>
<header><h1>p2pgate</h1><span class="badge" id="mode"></span></header>
<main id="app" class="hidden"></main>
<section id="login" class="login">
  <div class="card">
    <h2>Control token</h2>
    <p>Paste the token from the server's <code>UI:</code> line. It is stored only in this browser.</p>
    <input id="token" type="password" autocomplete="off" spellcheck="false" placeholder="token">
    <p><button id="save">Connect</button></p>
    <p id="error" class="hidden" style="color:#f87171"></p>
  </div>
</section>
<script src="/qr.js"></script>
<script src="/app.js"></script>
</body></html>`

const APP_JS = `'use strict'
const KEY = 'p2pgate.ui.token'
let token = null
let shownPin = null
let timer = null
const openQr = {}

function readHashToken () {
  const match = location.hash.match(/[#&]t=([0-9a-f]{8,128})/)
  return match ? match[1] : null
}

async function api (path) {
  const res = await fetch(path, { headers: { authorization: 'Bearer ' + token }, cache: 'no-store' })
  if (res.status === 401) throw new Error('unauthorized')
  if (!res.ok) throw new Error('HTTP ' + res.status)
  return res.json()
}

async function apiPost (path, payload) {
  const res = await fetch(path, {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + token,
      'content-type': 'application/json',
      'x-p2pgate-ui': '1'
    },
    body: JSON.stringify(payload)
  })
  return res.json().catch(() => ({ ok: false, error: 'HTTP ' + res.status }))
}

async function apiCommand (payload) {
  return apiPost('/api/command', payload)
}

function el (id) { return document.getElementById(id) }
function esc (value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
}
function bytes (n) {
  n = Number(n) || 0
  const units = ['B','KB','MB','GB','TB']
  let i = 0
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++ }
  return n.toFixed(n >= 10 || i === 0 ? 0 : 1) + ' ' + units[i]
}
function ago (ms) {
  const s = Math.max(0, Math.floor(Number(ms) / 1000))
  if (s < 60) return s + 's'
  const m = Math.floor(s / 60)
  if (m < 60) return m + 'm'
  const h = Math.floor(m / 60)
  if (h < 24) return h + 'h ' + (m % 60) + 'm'
  return Math.floor(h / 24) + 'd ' + (h % 24) + 'h'
}

function mount () {
  if (el('stat-uptime')) return
  el('app').innerHTML =
    '<div class="grid">' +
    '<div class="card"><h2>Uptime</h2><div class="big" id="stat-uptime">—</div></div>' +
    '<div class="card"><h2>Connections</h2><div class="big" id="stat-conn">—</div><div class="muted" id="stat-blocked">blocked 0</div></div>' +
    '<div class="card"><h2>Mux</h2><div class="big" id="stat-mux">—</div><div class="muted" id="stat-carriers">0 carriers</div></div>' +
    '<div class="card"><h2>Traffic in</h2><div class="big" id="stat-in">—</div></div>' +
    '<div class="card"><h2>Traffic out</h2><div class="big" id="stat-out">—</div></div>' +
    '<div class="card"><h2>Targets</h2><div class="big" id="stat-targets">—</div><div class="muted">default marked ★</div></div>' +
    '</div>' +
    '<div class="card" style="margin-top:.75rem"><h2>Active streams</h2><div id="streams"></div></div>' +
    '<div class="card" style="margin-top:.75rem"><h2>Targets</h2><div id="targets-list"></div></div>' +
    '<div class="card" style="margin-top:.75rem"><h2>Sessions</h2><div id="sessions"></div></div>' +
    '<div class="card" style="margin-top:.75rem"><h2>Session PIN</h2><div id="pin"></div></div>' +
    '<div class="card" style="margin-top:.75rem"><h2>Share a port</h2>' +
    '<div class="share-form">' +
    '<input id="share-port" type="number" min="1" max="65535" inputmode="numeric" placeholder="port">' +
    '<input id="share-ttl" type="number" min="1" max="1440" inputmode="numeric" value="30" aria-label="minutes">' +
    '<button id="share-create" data-action="create-share">Share</button></div>' +
    '<div id="share-status" class="muted" aria-live="polite"></div>' +
    '<div id="share-list"></div></div>'
}

function setText (id, value) {
  const node = el(id)
  const text = String(value)
  if (node && node.textContent !== text) node.textContent = text
}

function setHtml (id, html) {
  const node = el(id)
  if (!node || node.__html === html) return
  node.__html = html
  node.innerHTML = html
}

function render (s) {
  mount()
  setText('mode', s.mode + ' · ' + s.verificationMode + ' · ' + s.authMode)

  const t = s.traffic || {}
  const mux = t.mux || {}
  setText('stat-uptime', ago(s.uptimeMs))
  setText('stat-conn', s.activeConnections)
  setText('stat-blocked', 'blocked ' + (s.blockedCount || 0))
  setText('stat-mux', mux.channels || 0)
  setText('stat-carriers', (mux.carriers || 0) + ' carriers')
  setText('stat-in', bytes(t.totalIn))
  setText('stat-out', bytes(t.totalOut))
  setText('stat-targets', (s.targets || []).length)

  const active = Array.isArray(t.active) ? t.active : []
  const rows = active.map((r) => '<tr><td>' + esc(r.target) + '</td><td>' + esc(r.kind) + '</td><td>' +
    bytes(r.in) + '</td><td>' + bytes(r.out) + '</td><td>' + esc(ago(Date.now() - new Date(r.startedAt).getTime())) + '</td></tr>').join('')

  setHtml('streams', rows
    ? '<table><thead><tr><th>target</th><th>kind</th><th>in</th><th>out</th><th>age</th></tr></thead><tbody>' + rows + '</tbody></table>'
    : '<div class="empty">no active streams</div>')

  setHtml('targets-list',
    (s.targets || []).map((name) => '<div class="row"><span>' + (name === s.defaultTarget ? '★ ' : '') + esc(name) + '</span></div>').join('') ||
    '<div class="empty">none</div>')
}

function renderActions (s) {
  const keys = Array.isArray(s.activeKeys) ? s.activeKeys : []
  const rows = keys.map((key) => {
    const short = key.slice(0, 8) + '…' + key.slice(-6)
    return '<div class="row"><span>' + esc(short) + '</span>' +
      '<button data-action="revoke" data-key="' + esc(key) + '">Revoke</button></div>'
  }).join('')

  setHtml('sessions', rows || '<div class="empty">no active clients</div>')

  setHtml('pin', s.sessionPinAvailable
    ? (shownPin
        ? '<span class="big">' + esc(shownPin) + '</span> <button data-action="hide-pin">Hide</button>'
        : '<button data-action="pin">Show PIN</button>')
    : '<div class="empty">Session PIN is not enabled</div>')
}

function shareStatus (text, bad) {
  const node = el('share-status')
  if (!node) return
  node.textContent = text || ''
  node.style.color = bad ? '#f87171' : ''
}

async function renderShares () {
  const list = el('share-list')
  if (!list) return

  try {
    const res = await fetch('/api/shares', {
      headers: { authorization: 'Bearer ' + token },
      cache: 'no-store'
    })
    if (!res.ok) {
      setHtml('share-list', '<div class="empty">shares are unavailable on this server</div>')
      return
    }

    const data = await res.json()
    const shares = Array.isArray(data.shares) ? data.shares : []
    if (shares.length === 0) {
      for (const id of Object.keys(openQr)) delete openQr[id]
      setHtml('share-list', '<div class="empty">no active shares</div>')
      return
    }

    setHtml('share-list', shares.map((share) => {
      const minutes = Math.max(0, Math.round((share.expiresAt - Date.now()) / 60000))
      return '<div class="share-item">' +
        '<div class="share-meta"><span>port ' + esc(share.port) + '</span>' +
        '<span class="pill">' + minutes + 'm left</span></div>' +
        '<div class="share-actions">' +
        '<button data-action="send-share" data-link="' + esc(share.link) + '">Send</button>' +
        '<button data-action="copy-share" data-link="' + esc(share.link) + '">Copy</button>' +
        '<button data-action="share-qr" data-id="' + esc(share.id) + '" data-port="' + esc(share.port) + '" data-link="' + esc(share.link) + '">QR</button>' +
        '<button class="ghost" data-action="revoke-share" data-id="' + esc(share.id) + '">Revoke</button>' +
        '</div>' +
        '<div class="qr-box" id="qr-' + esc(share.id) + '"></div>' +
        '<div class="share-link">' + esc(share.link) + '</div>' +
        '</div>'
    }).join(''))
    restoreQr()
  } catch {
    setHtml('share-list', '<div class="empty">shares unavailable</div>')
  }
}

function restoreQr () {
  for (const id of Object.keys(openQr)) {
    const box = el('qr-' + id)
    if (!box) continue
    if (box.__qr === openQr[id] && box.style.display === 'block') continue
    box.__qr = openQr[id]
    box.innerHTML = openQr[id]
    box.style.display = 'block'
  }
}

function formState () {
  const port = el('share-port')
  const ttl = el('share-ttl')
  return {
    port: port ? port.value : '',
    ttl: ttl ? ttl.value : '',
    focused: Boolean(port && port === document.activeElement) ||
      Boolean(ttl && ttl === document.activeElement)
  }
}

function restoreForm (state) {
  const port = el('share-port')
  const ttl = el('share-ttl')
  if (port && state.port) port.value = state.port
  if (ttl && state.ttl) ttl.value = state.ttl
}

async function tick () {
  const form = formState()
  if (form.focused) return

  try {
    const s = await api('/api/status')
    const login = el('login')
    const app = el('app')
    if (!login.classList.contains('hidden')) login.classList.add('hidden')
    if (app.classList.contains('hidden')) app.classList.remove('hidden')
    render(s)
    renderActions(s)
    restoreForm(form)
    await renderShares()
  } catch (err) {
    if (err.message === 'unauthorized') showLogin()
  }
}

function showLogin () {
  const login = el('login')
  const app = el('app')
  if (login.classList.contains('hidden')) login.classList.remove('hidden')
  if (!app.classList.contains('hidden')) app.classList.add('hidden')
  if (timer) { clearInterval(timer); timer = null }
}

function start () {
  token = localStorage.getItem(KEY)
  if (!token) { showLogin(); return }
  tick().then(() => {
    if (!timer) timer = setInterval(tick, 5000)
  })
}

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

el('app').addEventListener('click', async (event) => {
  if (!event.target || !event.target.closest) return
  const button = event.target.closest('button[data-action]')
  if (!button) return
  const action = button.getAttribute('data-action')

  try {
    if (action === 'revoke') {
      if (!confirm('Revoke this client?')) return
      const result = await apiCommand({ cmd: 'revoke', key: button.getAttribute('data-key') })
      if (!result.ok) alert(result.message || result.error)
    } else if (action === 'pin') {
      const result = await apiCommand({ cmd: 'pin' })
      if (result.ok) {
        shownPin = result.formatted
        tick()
      } else {
        alert(result.message || result.error)
      }
    } else if (action === 'hide-pin') {
      shownPin = null
      tick()
    } else if (action === 'create-share') {
      const port = Number((el('share-port') || {}).value)
      const ttl = Number((el('share-ttl') || {}).value || 30)
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        shareStatus('port must be between 1 and 65535', true)
        return
      }
      if (!Number.isInteger(ttl) || ttl < 1 || ttl > 1440) {
        shareStatus('minutes must be between 1 and 1440', true)
        return
      }

      const label = button.textContent
      button.disabled = true
      button.textContent = 'Creating…'
      shareStatus('creating share…')
      try {
        const result = await apiPost('/api/share', { port, ttlMinutes: ttl })
        if (result.ok) {
          shareStatus('share ready — tap Send, Copy or QR below')
          await renderShares()
        } else {
          shareStatus(result.message || result.error || 'create failed', true)
        }
      } catch (err) {
        shareStatus(err.message || 'create failed', true)
      } finally {
        button.disabled = false
        button.textContent = label
      }
    } else if (action === 'send-share') {
      const link = button.getAttribute('data-link')
      if (navigator.share) {
        try {
          await navigator.share({ title: 'p2pgate share', text: link })
        } catch {
          // Cancelled or unsupported; nothing to do.
        }
      } else {
        try {
          await navigator.clipboard.writeText(link)
          button.textContent = 'Copied'
          setTimeout(() => { button.textContent = 'Send' }, 1500)
        } catch {
          alert(link)
        }
      }
    } else if (action === 'copy-share') {
      const link = button.getAttribute('data-link')
      try {
        await navigator.clipboard.writeText(link)
        button.textContent = 'Copied'
        setTimeout(() => { button.textContent = 'Copy' }, 1500)
      } catch {
        alert(link)
      }
    } else if (action === 'share-qr') {
      const id = button.getAttribute('data-id')
      const box = el('qr-' + id)
      if (!box) return
      if (openQr[id]) {
        delete openQr[id]
        box.__qr = null
        box.innerHTML = ''
        box.style.display = 'none'
        return
      }
      const text = 'p2pgate share ' + button.getAttribute('data-port') + '\\n' +
        button.getAttribute('data-link')
      const svg = typeof qrSvg === 'function' ? qrSvg(text) : null
      if (!svg) {
        alert('This link is too long for a QR code')
        return
      }
      openQr[id] = svg
      box.__qr = svg
      box.innerHTML = svg
      box.style.display = 'block'
    } else if (action === 'revoke-share') {
      if (!confirm('Revoke this share?')) return
      const id = button.getAttribute('data-id')
      const result = await apiPost('/api/share/revoke', { id })
      if (result.ok) {
        delete openQr[id]
      } else {
        alert(result.error || 'revoke failed')
      }
    }
    tick()
  } catch (err) {
    alert(err.message === 'unauthorized' ? 'Token expired; reload the page' : err.message)
  }
})

const fromHash = readHashToken()
if (fromHash) {
  localStorage.setItem(KEY, fromHash)
  history.replaceState(null, '', '/')
}

start()
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {})
`

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1)
    table[n] = c
  }
  return table
})()

function crc32(buffer) {
  let crc = -1
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xFF] ^ (crc >>> 8)
  }
  return (crc ^ -1) >>> 0
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii')
  const length = Buffer.allocUnsafe(4)
  length.writeUInt32BE(data.length, 0)
  const crcInput = Buffer.concat([typeBuffer, data])
  const crc = Buffer.allocUnsafe(4)
  crc.writeUInt32BE(crc32(crcInput), 0)
  return Buffer.concat([length, typeBuffer, data, crc])
}

function makeIconPng(size) {
  const stride = size * 4 + 1
  const raw = Buffer.allocUnsafe(stride * size)
  const cx = size / 2
  const cy = size / 2
  const radius = size * 0.30
  const dotX = size * 0.66
  const dotY = size * 0.70
  const dotR = size * 0.075

  for (let y = 0; y < size; y += 1) {
    const row = y * stride
    raw[row] = 0
    for (let x = 0; x < size; x += 1) {
      const offset = row + 1 + x * 4
      let r = 11
      let g = 18
      let b = 32

      const dx = x - cx
      const dy = y - cy
      if (dx * dx + dy * dy <= radius * radius) {
        r = 96; g = 165; b = 250
      }

      const gx = x - dotX
      const gy = y - dotY
      if (gx * gx + gy * gy <= dotR * dotR) {
        r = 34; g = 197; b = 94
      }

      raw[offset] = r
      raw[offset + 1] = g
      raw[offset + 2] = b
      raw[offset + 3] = 255
    }
  }

  const ihdr = Buffer.allocUnsafe(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

const ICON_192 = makeIconPng(192)
const ICON_512 = makeIconPng(512)

const MANIFEST = JSON.stringify({
  name: 'p2pgate',
  short_name: 'p2pgate',
  description: 'p2pgate server status',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  background_color: '#0b1220',
  theme_color: '#0b1220',
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
    { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'maskable' }
  ]
})

const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" rx="96" fill="#0b1220"/>
<path d="M150 380V132h96c54 0 88 30 88 78s-34 78-88 78h-40v92z" fill="#60a5fa"/>
<circle cx="340" cy="352" r="34" fill="#22c55e"/>
</svg>`

const SW = `'use strict'
const CACHE = 'p2pgate-ui-v4'
const SHELL = ['/', '/app.js', '/qr.js', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png']
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)))
  self.skipWaiting()
})
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))))
  self.clients.claim()
})
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.pathname.startsWith('/api/')) return

  const shellRequest = event.request.mode === 'navigate' ||
    url.pathname === '/app.js' ||
    url.pathname === '/manifest.webmanifest'

  if (shellRequest) {
    event.respondWith(
      fetch(event.request).then((response) => {
        const copy = response.clone()
        caches.open(CACHE).then((cache) => cache.put(event.request, copy)).catch(() => {})
        return response
      }).catch(() => caches.match(event.request))
    )
    return
  }

  event.respondWith(caches.match(event.request).then((hit) => hit || fetch(event.request)))
})
`

function readJsonBody(req, limit = 4096) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []

    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a))
  const right = Buffer.from(String(b))
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

function tokenFrom(req) {
  const header = req.headers.authorization
  if (typeof header === 'string' && header.startsWith('Bearer ')) return header.slice(7).trim()
  return null
}

function redactStatus(status) {
  const traffic = status.traffic || {}
  return {
    ok: status.ok === true,
    mode: status.mode,
    verificationMode: status.verificationMode,
    authMode: status.authMode,
    targetPort: status.targetPort,
    targets: status.targets,
    defaultTarget: status.defaultTarget,
    activeConnections: status.activeConnections,
    activeKeys: Array.isArray(status.activeKeys) ? status.activeKeys : [],
    blockedCount: status.blockedCount,
    sessionPinAvailable: status.sessionPinAvailable,
    uptimeMs: status.uptimeMs,
    listeningSlots: status.listeningSlots,
    traffic: {
      totalIn: traffic.totalIn,
      totalOut: traffic.totalOut,
      mux: traffic.mux,
      active: Array.isArray(traffic.active)
        ? traffic.active.map((entry) => ({
            id: entry.id,
            target: entry.target,
            kind: entry.kind,
            startedAt: entry.startedAt,
            in: entry.in,
            out: entry.out,
            channels: entry.channels
          }))
        : []
    }
  }
}

function loadOrCreateToken(tokenPath) {
  if (typeof tokenPath !== 'string' || tokenPath.trim() === '') {
    return crypto.randomBytes(24).toString('hex')
  }

  try {
    const existing = fs.readFileSync(tokenPath, 'utf8').trim()
    if (/^[0-9a-f]{32,128}$/.test(existing)) return existing
  } catch {
    // Create it below.
  }

  const token = crypto.randomBytes(24).toString('hex')
  fs.mkdirSync(path.dirname(tokenPath), { recursive: true, mode: 0o700 })
  fs.writeFileSync(tokenPath, token + '\n', { mode: 0o600 })
  return token
}

async function startUiServer(options = {}) {
  const port = Number.isInteger(options.port) ? options.port : 0
  const command = options.command
  const shareManager = options.shareManager || null
  const log = typeof options.log === 'function' ? options.log : () => {}

  if (typeof command !== 'function') {
    throw new Error('ui server requires a command handler')
  }

  const token = options.token || loadOrCreateToken(options.tokenPath)

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    const pathname = url.pathname

    if (pathname === '/api/status') {
      if (!safeEqual(tokenFrom(req) || '', token)) {
        res.writeHead(401, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store'
        })
        res.end('{"ok":false,"error":"UNAUTHORIZED"}')
        return
      }

      try {
        const status = await command({ cmd: 'status' })
        const body = JSON.stringify(redactStatus(status))
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff'
        })
        res.end(body)
      } catch (err) {
        log(`ui status failed: ${err.message}`)
        res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
        res.end('{"ok":false,"error":"INTERNAL"}')
      }
      return
    }

    if (pathname === '/api/command') {
      if (req.method !== 'POST') {
        res.writeHead(405, { allow: 'POST', 'content-type': 'application/json; charset=utf-8' })
        res.end('{"ok":false,"error":"METHOD_NOT_ALLOWED"}')
        return
      }

      if (!safeEqual(tokenFrom(req) || '', token)) {
        res.writeHead(401, { 'content-type': 'application/json; charset=utf-8' })
        res.end('{"ok":false,"error":"UNAUTHORIZED"}')
        return
      }

      if (req.headers['x-p2pgate-ui'] !== '1') {
        res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' })
        res.end('{"ok":false,"error":"FORBIDDEN"}')
        return
      }

      let body
      try {
        body = await readJsonBody(req)
      } catch {
        res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
        res.end('{"ok":false,"error":"BAD_REQUEST"}')
        return
      }

      const allowed = body && (body.cmd === 'revoke' || body.cmd === 'pin')
      if (!allowed) {
        res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' })
        res.end('{"ok":false,"error":"COMMAND_NOT_ALLOWED"}')
        return
      }

      const request = body.cmd === 'revoke'
        ? { cmd: 'revoke', key: String(body.key || '') }
        : { cmd: 'pin' }

      try {
        const result = await command(request)
        res.writeHead(result && result.ok ? 200 : 400, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store'
        })
        res.end(JSON.stringify(result))
      } catch (err) {
        log(`ui command failed: ${err.message}`)
        res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
        res.end('{"ok":false,"error":"INTERNAL"}')
      }
      return
    }

    if (pathname.startsWith('/api/share')) {
      const authed = safeEqual(tokenFrom(req) || '', token)

      if (pathname === '/api/shares' && req.method === 'GET') {
        if (!authed) {
          res.writeHead(401, { 'content-type': 'application/json; charset=utf-8' })
          res.end('{"ok":false,"error":"UNAUTHORIZED"}')
          return
        }
        if (!shareManager) {
          res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' })
          res.end('{"ok":false,"error":"SHARES_DISABLED"}')
          return
        }
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store'
        })
        res.end(JSON.stringify({ ok: true, shares: shareManager.list() }))
        return
      }

      if (req.method !== 'POST' || req.headers['x-p2pgate-ui'] !== '1') {
        res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' })
        res.end('{"ok":false,"error":"FORBIDDEN"}')
        return
      }

      if (!authed) {
        res.writeHead(401, { 'content-type': 'application/json; charset=utf-8' })
        res.end('{"ok":false,"error":"UNAUTHORIZED"}')
        return
      }

      if (!shareManager) {
        res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' })
        res.end('{"ok":false,"error":"SHARES_DISABLED"}')
        return
      }

      let body
      try {
        body = await readJsonBody(req)
      } catch {
        res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
        res.end('{"ok":false,"error":"BAD_REQUEST"}')
        return
      }

      try {
        if (pathname === '/api/share') {
          const port = Number(body.port)
          const ttlMinutes = body.ttlMinutes === undefined ? 30 : Number(body.ttlMinutes)

          if (!Number.isInteger(port) || port < 1 || port > 65535) {
            res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
            res.end('{"ok":false,"error":"PORT_INVALID"}')
            return
          }
          if (!Number.isInteger(ttlMinutes) || ttlMinutes < 1 || ttlMinutes > 1440) {
            res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
            res.end('{"ok":false,"error":"TTL_INVALID"}')
            return
          }

          const share = await shareManager.create({
            port,
            ttlMs: ttlMinutes * 60_000
          })

          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, share }))
          return
        }

        if (pathname === '/api/share/revoke') {
          const revoked = await shareManager.revoke(String(body.id || ''))
          res.writeHead(revoked ? 200 : 404, { 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: revoked, revoked }))
          return
        }

        res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' })
        res.end('{"ok":false,"error":"NOT_FOUND"}')
      } catch (err) {
        log(`ui share failed: ${err.message}`)
        res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({
          ok: false,
          error: err.code || 'SHARE_FAILED',
          message: err.message
        }))
      }
      return
    }

    const staticFiles = {
      '/': ['text/html; charset=utf-8', APP_HTML],
      '/app.js': ['text/javascript; charset=utf-8', APP_JS],
      '/qr.js': ['text/javascript; charset=utf-8', QR_JS],
      '/manifest.webmanifest': ['application/manifest+json; charset=utf-8', MANIFEST],
      '/sw.js': ['text/javascript; charset=utf-8', SW],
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
      'content-security-policy': "default-src 'self'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'",
      'referrer-policy': 'no-referrer'
    })
    res.end(entry[1])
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

module.exports = {
  startUiServer
}
