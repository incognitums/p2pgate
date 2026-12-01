'use strict'

// Read-only static file server for `p2pgate share --file <dir>`.
//
// It binds 127.0.0.1 only and is meant to be reached through the tunnel, so the share
// link (password + TTL) is the access control. No uploads, no deletes, no traversal.

const fs = require('node:fs')
const fsp = require('node:fs/promises')
const http = require('node:http')
const path = require('node:path')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.gz': 'application/gzip',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm'
}

function contentType(file) {
  return MIME[path.extname(file).toLowerCase()] || 'application/octet-stream'
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function humanSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[index]}`
}

function page(title, body, script) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root{color-scheme:light dark}
body{font:16px/1.45 system-ui,sans-serif;margin:1.25rem;max-width:60rem}
h1{font-size:1.15rem;margin:0 0 1rem}
ul{list-style:none;padding:0;margin:0}
li{display:flex;gap:.75rem;align-items:baseline;padding:.45rem 0;border-bottom:1px solid #8883}
a{color:#3b82f6;text-decoration:none;overflow-wrap:anywhere}
a:hover{text-decoration:underline}
.meta{color:#8a8a8a;font-size:.85rem;margin-left:auto;white-space:nowrap}
.empty{color:#8a8a8a}
#bar{display:flex;align-items:center;gap:.5rem;margin:0 0 1rem}
#bar[hidden]{display:none}
#back{display:inline-flex;align-items:center;gap:.4rem;padding:.5rem .9rem;border-radius:10px;background:#2563eb;color:#fff;font-size:.92rem;font-weight:600}
#back:hover{text-decoration:none;filter:brightness(1.1)}
</style></head><body>
<div id="bar" hidden><a id="back" href="/">← Back to p2pgate</a></div>
${body}${script ? `\n${script}` : ''}
</body></html>`
}

function redirect(res, location) {
  res.writeHead(301, { location, 'content-type': 'text/plain; charset=utf-8' })
  res.end('moved')
}

function fail(res, status, message) {
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'x-content-type-options': 'nosniff'
  })
  res.end(message)
}

async function listDirectory(res, dir, urlPath) {
  const entries = await fsp.readdir(dir, { withFileTypes: true })
  const rows = []

  if (urlPath !== '/') {
    rows.push('<li><a href="../">../</a></li>')
  }

  const sorted = entries.sort((a, b) => {
    if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1
    return a.name.localeCompare(b.name)
  })

  for (const entry of sorted) {
    const isDir = entry.isDirectory()
    const href = encodeURIComponent(entry.name) + (isDir ? '/' : '')
    let meta = ''

    if (!isDir) {
      try {
        const stat = await fsp.stat(path.join(dir, entry.name))
        meta = humanSize(stat.size)
      } catch {
        meta = ''
      }
    }

    rows.push(
      `<li><a href="${href}">${escapeHtml(entry.name)}${isDir ? '/' : ''}</a>` +
      (meta ? `<span class="meta">${meta}</span>` : '') + '</li>'
    )
  }

  if (rows.length === 0) rows.push('<li class="empty">empty directory</li>')

  const body = `<h1>${escapeHtml(urlPath)}</h1><ul>${rows.join('')}</ul>`
  const script = `<script>
(function () {
  if (window.top !== window.self) return
  var key = 'p2pgate.back'
  var m = /[#&]back=([^&]+)/.exec(location.hash)
  if (m) { try { sessionStorage.setItem(key, decodeURIComponent(m[1])) } catch (e) {} }
  var back = null
  try { back = sessionStorage.getItem(key) } catch (e) {}
  if (!back) return
  var bar = document.getElementById('bar')
  var link = document.getElementById('back')
  if (bar && link) { link.href = back; bar.hidden = false }
})()
</script>`
  const html = page(urlPath, body, script)
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': Buffer.byteLength(html),
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"
  })
  res.end(html)
}

function parseRange(header, size) {
  if (typeof header !== 'string') return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) return null

  let start = match[1] === '' ? null : Number(match[1])
  let end = match[2] === '' ? null : Number(match[2])

  if (start === null && end === null) return null
  if (start === null) {
    start = Math.max(0, size - end)
    end = size - 1
  } else if (end === null || end >= size) {
    end = size - 1
  }

  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || start >= size) {
    return null
  }

  return { start, end }
}

async function startFileServer(options = {}) {
  const rootInput = options.root
  if (typeof rootInput !== 'string' || rootInput.trim() === '') {
    const err = new Error('file server root is required')
    err.code = 'CONFIG_INVALID'
    throw err
  }

  const root = await fsp.realpath(path.resolve(rootInput))
  const stat = await fsp.stat(root)
  if (!stat.isDirectory()) {
    const err = new Error(`not a directory: ${root}`)
    err.code = 'CONFIG_INVALID'
    throw err
  }

  const host = options.host || '127.0.0.1'
  const port = Number.isInteger(options.port) ? options.port : 0
  const log = typeof options.log === 'function' ? options.log : () => {}

  const server = http.createServer((req, res) => {
    void handle(req, res).catch((err) => {
      log(`file server error: ${err.message}`)
      if (!res.headersSent) fail(res, 500, 'internal error')
      else res.destroy()
    })
  })

  async function handle(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('allow', 'GET, HEAD')
      fail(res, 405, 'method not allowed')
      return
    }

    let pathname
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname)
    } catch {
      fail(res, 400, 'bad request')
      return
    }

    if (pathname.includes('\0')) {
      fail(res, 400, 'bad request')
      return
    }

    const target = path.resolve(root, `.${pathname}`)

    let real
    try {
      real = await fsp.realpath(target)
    } catch {
      fail(res, 404, 'not found')
      return
    }

    if (real !== root && !real.startsWith(root + path.sep)) {
      fail(res, 403, 'forbidden')
      return
    }

    const info = await fsp.stat(real)

    if (info.isDirectory()) {
      if (!pathname.endsWith('/')) {
        redirect(res, `${pathname}/`)
        return
      }
      await listDirectory(res, real, pathname)
      return
    }

    if (!info.isFile()) {
      fail(res, 403, 'forbidden')
      return
    }

    const headers = {
      'content-type': contentType(real),
      'x-content-type-options': 'nosniff',
      'accept-ranges': 'bytes',
      'cache-control': 'no-store'
    }

    const range = parseRange(req.headers.range, info.size)
    if (range) {
      headers['content-range'] = `bytes ${range.start}-${range.end}/${info.size}`
      headers['content-length'] = range.end - range.start + 1
      res.writeHead(206, headers)
      if (req.method === 'HEAD') {
        res.end()
        return
      }
      fs.createReadStream(real, { start: range.start, end: range.end }).pipe(res)
      return
    }

    headers['content-length'] = info.size
    res.writeHead(200, headers)
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    fs.createReadStream(real).pipe(res)
  }

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, resolve)
  })

  const address = server.address()

  return {
    root,
    host,
    port: address.port,
    url: `http://${host}:${address.port}/`,
    close: () => new Promise((resolve) => server.close(() => resolve()))
  }
}

module.exports = {
  startFileServer,
  contentType,
  parseRange,
  humanSize
}
