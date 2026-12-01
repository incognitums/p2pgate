'use strict'

// Shared static assets for the two PWAs (server mode and client mode).
// Kept dependency-free: icons are generated at startup so the package does not
// ship binaries.

const zlib = require('node:zlib')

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

const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" rx="96" fill="#0b1220"/>
<path d="M150 380V132h96c54 0 88 30 88 78s-34 78-88 78h-40v92z" fill="#60a5fa"/>
<circle cx="340" cy="352" r="34" fill="#22c55e"/>
</svg>`

function makeManifest(options = {}) {
  return JSON.stringify({
    name: options.name || 'p2pgate',
    short_name: 'p2pgate',
    description: options.description || 'p2pgate',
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
}

function makeServiceWorker(options = {}) {
  const cache = options.cache || 'p2pgate-ui-v1'
  const shell = JSON.stringify(options.shell || ['/'])

  return `'use strict'
const CACHE = ${JSON.stringify(cache)}
const SHELL = ${shell}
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
    SHELL.indexOf(url.pathname) !== -1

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
}

module.exports = {
  ICON,
  ICON_192,
  ICON_512,
  makeIconPng,
  makeManifest,
  makeServiceWorker
}
