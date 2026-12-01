'use strict'

// Runtime controller for the client UI: it owns one tunnel at a time and can
// start/stop it from a scanned or pasted share link. Kept free of HTTP so it can
// be unit-tested with a stub session.

const { decodeShareLink } = require('./share')
const { startClient } = require('./client')
const { createClientPasswordConfig } = require('./quickstart')
const { probeTarget } = require('./target-probe')

function controllerError(message, code) {
  const err = new Error(message)
  err.code = code
  return err
}

function settledKind(kind) {
  return kind === 'http' || kind === 'ssh'
}

function defaultStartSession(options, request) {
  const config = createClientPasswordConfig({
    masterSecret: request.share.secret,
    localPort: request.localPort
  })

  if (options.clientKeyPath) config.clientKeyPath = options.clientKeyPath
  config.target = request.share.target

  return startClient(config, { credential: request.share.password, mux: options.mux })
}

function createClientController(options = {}) {
  const log = typeof options.log === 'function' ? options.log : () => {}
  const startSession = options.startSession || ((request) => defaultStartSession(options, request))
  const probe = typeof options.probe === 'function' ? options.probe : probeTarget
  const baseLocalPort = Number.isInteger(options.localPort) ? options.localPort : 8022

  let session = null
  let state = 'idle'
  let info = null
  let error = null

  async function closeSession() {
    if (!session) return
    const current = session
    session = null
    try {
      await current.close()
    } catch (err) {
      log(`client close failed: ${err.message}`)
    }
  }

  async function connect(link) {
    if (state === 'connecting') {
      throw controllerError('a connection is already starting', 'CLIENT_BUSY')
    }

    state = 'connecting'
    error = null
    info = null
    await closeSession()

    let share
    try {
      share = decodeShareLink(typeof link === 'string' ? link : '')
    } catch (err) {
      state = 'error'
      error = {
        code: (err && err.code) || 'SHARE_LINK_INVALID',
        message: err && err.code === 'SHARE_LINK_EXPIRED'
          ? 'this share link has expired'
          : 'this is not a valid p2pgate share link'
      }
      throw controllerError(error.message, error.code)
    }

    let started
    try {
      started = await startSession({ share, localPort: baseLocalPort })
    } catch (err) {
      if (err && err.code === 'EADDRINUSE') {
        log(`local port ${baseLocalPort} is busy, retrying on a free port`)
        try {
          started = await startSession({ share, localPort: 0 })
        } catch (retryError) {
          state = 'error'
          error = {
            code: (retryError && retryError.code) || 'CONNECT_FAILED',
            message: String((retryError && retryError.message) || retryError)
          }
          throw retryError
        }
      } else {
        state = 'error'
        error = {
          code: (err && err.code) || 'CONNECT_FAILED',
          message: String((err && err.message) || err)
        }
        throw err
      }
    }

    session = started
    const address = started.address()

    info = {
      target: started.target || share.target,
      port: address.port,
      mode: started.mode,
      remotePort: share.port,
      expiresAt: share.expiresAt,
      startedAt: Date.now(),
      kind: null
    }
    state = 'ready'
    log(`client ready on 127.0.0.1:${address.port} (target ${info.target})`)

    // Probe in the background: the first connection through the tunnel can take
    // a few seconds, and the UI should not wait on that.
    const owner = session
    void (async () => {
      let kind = 'unknown'
      try {
        kind = await probe(address.port)
        if (kind === 'unknown') kind = await probe(address.port)
      } catch {
        kind = 'unknown'
      }
      if (session !== owner || state !== 'ready') return
      info.kind = settledKind(kind) ? kind : 'unknown'
      log(`client target speaks ${info.kind}`)
    })()

    return status()
  }

  async function disconnect() {
    await closeSession()
    state = 'idle'
    info = null
    error = null
    return status()
  }

  function status() {
    if (state === 'ready' && session) {
      return {
        state,
        target: info.target,
        port: info.port,
        mode: info.mode,
        remotePort: info.remotePort,
        expiresAt: info.expiresAt,
        uptimeMs: Date.now() - info.startedAt,
        activeConnections: session.activeConnections || 0,
        muxActive: Boolean(session.muxActive),
        kind: info.kind,
        openUrl: info.kind === 'http' ? `http://127.0.0.1:${info.port}/` : null,
        error: null
      }
    }

    return {
      state,
      target: null,
      port: null,
      mode: null,
      remotePort: null,
      expiresAt: null,
      uptimeMs: 0,
      activeConnections: 0,
      muxActive: false,
      kind: null,
      openUrl: null,
      error
    }
  }

  return { connect, disconnect, status, close: disconnect }
}

module.exports = { createClientController }
