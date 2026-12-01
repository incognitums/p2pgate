'use strict'

// Temporary sharing: expose one local port through an isolated p2pgate server whose
// rendezvous secret and password are generated per share and die with it.
//
// The link is a bearer credential: anyone holding it can connect until the TTL expires
// or the share process stops. The server still enforces the target (only the shared one)
// and normal authentication; it never exposes the main server's targets.

const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const {
  deriveScramVerifier,
  serializeScramVerifier
} = require('./crypto-utils')
const { generateClientKey } = require('./keygen')
const { startServer } = require('./server')
const { startFileServer } = require('./file-server')

const SHARE_VERSION = 1
const SHARE_PREFIX = 'p2pgate://'
const SHARE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const DEFAULT_TTL_MS = 30 * 60 * 1000

function generateSharePassword(length = 24) {
  const bytes = crypto.randomBytes(length)
  let out = ''

  for (let i = 0; i < length; i += 1) {
    out += SHARE_ALPHABET[bytes[i] % SHARE_ALPHABET.length]
  }

  return out
}

function encodeShareLink(payload) {
  const body = {
    v: SHARE_VERSION,
    s: payload.secret,
    p: payload.password,
    t: payload.target,
    port: payload.port,
    e: payload.expiresAt
  }

  return SHARE_PREFIX + Buffer.from(JSON.stringify(body), 'utf8').toString('base64url')
}

function shareError(message, code) {
  const err = new Error(message)
  err.code = code
  return err
}

function decodeShareLink(link) {
  if (typeof link !== 'string') {
    throw shareError('share link must start with p2pgate://', 'SHARE_LINK_INVALID')
  }

  // Tolerate text copied from a scanner or chat app: surrounding whitespace,
  // quotes, and a label line around the actual link (the UI QR encodes one so
  // camera apps show it as text instead of "no usable data").
  let text = link.trim()
  const start = text.indexOf(SHARE_PREFIX)
  if (start < 0) {
    throw shareError('share link must start with p2pgate://', 'SHARE_LINK_INVALID')
  }
  text = text.slice(start)
  const stop = text.search(/\s/)
  if (stop > 0) text = text.slice(0, stop)
  text = text.replace(/["'<>]+$/, '')

  let body
  try {
    body = JSON.parse(Buffer.from(text.slice(SHARE_PREFIX.length), 'base64url').toString('utf8'))
  } catch {
    throw shareError('share link is not valid base64/JSON', 'SHARE_LINK_INVALID')
  }

  if (!body || body.v !== SHARE_VERSION) {
    throw shareError('unsupported share link version', 'SHARE_LINK_VERSION')
  }

  if (typeof body.s !== 'string' || !/^[0-9a-f]{64}$/.test(body.s)) {
    throw shareError('share link has an invalid secret', 'SHARE_LINK_INVALID')
  }

  if (typeof body.p !== 'string' || body.p.length < 8 || body.p.length > 128) {
    throw shareError('share link has an invalid password', 'SHARE_LINK_INVALID')
  }

  if (typeof body.t !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(body.t)) {
    throw shareError('share link has an invalid target', 'SHARE_LINK_INVALID')
  }

  if (!Number.isInteger(body.port) || body.port < 1 || body.port > 65535) {
    throw shareError('share link has an invalid port', 'SHARE_LINK_INVALID')
  }

  if (!Number.isFinite(body.e) || body.e <= 0) {
    throw shareError('share link has an invalid expiry', 'SHARE_LINK_INVALID')
  }

  if (Date.now() > body.e) {
    throw shareError('share link has expired', 'SHARE_LINK_EXPIRED')
  }

  return {
    version: body.v,
    secret: body.s,
    password: body.p,
    target: body.t,
    port: body.port,
    expiresAt: body.e
  }
}

/**
 * Starts an isolated server that exposes only 127.0.0.1:port under a fresh secret and
 * password. Returns the link plus a close() that tears the listener down.
 */
async function startShare(options) {
  const log = typeof options.log === 'function' ? options.log : () => {}
  const fileRoot = options.fileRoot === undefined || options.fileRoot === null
    ? null
    : String(options.fileRoot)
  let port = Number(options.port)

  if (fileRoot !== null) {
    if (options.port === undefined || options.port === null) {
      port = 0
    }
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw shareError('port must be an integer between 0 and 65535', 'CONFIG_INVALID')
    }
  } else if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw shareError('port must be an integer between 1 and 65535', 'CONFIG_INVALID')
  }

  const ttlMs = Number.isInteger(options.ttlMs) && options.ttlMs > 0
    ? options.ttlMs
    : DEFAULT_TTL_MS
  const targetName = options.targetName === undefined ? 'share' : String(options.targetName)

  if (!/^[A-Za-z0-9_-]{1,32}$/.test(targetName)) {
    throw shareError('target must be 1-32 chars: A-Z a-z 0-9 _ -', 'CONFIG_INVALID')
  }

  const secret = crypto.randomBytes(32).toString('hex')
  const password = generateSharePassword()
  const expiresAt = Date.now() + ttlMs
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p2pgate-share-'))

  let fileServer = null
  if (fileRoot !== null) {
    fileServer = await startFileServer({ root: fileRoot, port, log })
    port = fileServer.port
  }

  const verifier = serializeScramVerifier(await deriveScramVerifier(password))
  const clientKeyPath = path.join(dir, 'server-key.json')
  await generateClientKey(clientKeyPath)

  const config = {
    mode: 'server',
    masterSecret: secret,
    authMode: 'password',
    targetHost: '127.0.0.1',
    targetPort: port,
    localPort: 0,
    targets: {
      [targetName]: { host: '127.0.0.1', port }
    },
    defaultTarget: targetName,
    clientKeyPath,
    allowedClientKeys: [],
    verificationMode: 'hybrid',
    trustedDevicesFile: path.join(dir, 'trusted_devices'),
    auditLog: { enabled: false },
    customBootstrap: Array.isArray(options.customBootstrap) ? options.customBootstrap : [],
    authPin: { enabled: true, unattended: verifier },
    telegramAlert: { enabled: false, botToken: '', chatId: '' },
    compress: false
  }

  const server = await startServer(config, {
    log,
    showSessionPin: false,
    sendStartupAlert: false,
    interactive: false,
    controlSocket: false
  })

  let closed = false
  let timer = null

  const close = async () => {
    if (closed) return
    closed = true
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }

    try { await server.close() } catch { /* Ignore. */ }
    if (fileServer) {
      try { await fileServer.close() } catch { /* Ignore. */ }
    }
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* Ignore. */ }
  }

  timer = setTimeout(() => { void close() }, ttlMs)
  if (typeof timer.unref === 'function') timer.unref()

  return {
    link: encodeShareLink({ secret, password, target: targetName, port, expiresAt }),
    secret,
    password,
    target: targetName,
    port,
    expiresAt,
    fileServer,
    close
  }
}

function renderQr(text) {
  const result = spawnSync('qrencode', ['-t', 'ANSIUTF8', text], {
    encoding: 'utf8',
    timeout: 5_000,
    windowsHide: true
  })

  if (result.error || result.status !== 0 || !result.stdout) return null
  return result.stdout
}

function createShareManager(options = {}) {
  const shares = new Map()
  const max = Number.isInteger(options.max) ? options.max : 3
  const customBootstrap = Array.isArray(options.customBootstrap)
    ? options.customBootstrap
    : []
  const log = typeof options.log === 'function' ? options.log : () => {}
  let seq = 0

  return {
    async create ({ port, ttlMs, fileRoot }) {
      if (shares.size >= max) {
        throw shareError(`too many active shares (max ${max})`, 'SHARE_LIMIT')
      }

      const id = `s${++seq}`
      const isFileShare = fileRoot !== undefined && fileRoot !== null
      const share = await startShare({
        port,
        ttlMs,
        fileRoot: isFileShare ? fileRoot : null,
        targetName: isFileShare ? 'files' : `share${seq}`,
        customBootstrap,
        log
      })

      const timer = setTimeout(() => { shares.delete(id) }, ttlMs)
      if (typeof timer.unref === 'function') timer.unref()
      shares.set(id, { share, timer, fileRoot: isFileShare ? share.fileServer.root : null })

      return {
        id,
        link: share.link,
        port: share.port,
        fileRoot: isFileShare ? share.fileServer.root : null,
        expiresAt: share.expiresAt
      }
    },

    list () {
      return [...shares.entries()].map(([id, entry]) => ({
        id,
        link: entry.share.link,
        port: entry.share.port,
        fileRoot: entry.fileRoot,
        expiresAt: entry.share.expiresAt
      }))
    },

    get (id) {
      const entry = shares.get(id)
      if (!entry) return null
      return {
        id,
        link: entry.share.link,
        port: entry.share.port,
        fileRoot: entry.fileRoot,
        expiresAt: entry.share.expiresAt
      }
    },

    async revoke (id) {
      const entry = shares.get(id)
      if (!entry) return false
      shares.delete(id)
      clearTimeout(entry.timer)
      await entry.share.close()
      return true
    },

    async close () {
      for (const entry of shares.values()) {
        clearTimeout(entry.timer)
        try { await entry.share.close() } catch { /* Ignore. */ }
      }
      shares.clear()
    }
  }
}

module.exports = {
  SHARE_VERSION,
  SHARE_PREFIX,
  DEFAULT_TTL_MS,
  generateSharePassword,
  encodeShareLink,
  decodeShareLink,
  renderQr,
  startShare,
  createShareManager
}
