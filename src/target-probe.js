'use strict'

// Guess what speaks on the local end of a fresh tunnel so the client UI can send
// the browser straight to the file/page listing instead of asking first.
//
// The probe only talks to 127.0.0.1: it waits briefly for an unsolicited banner
// (SSH sends one), then tries a single HTTP/1.0 request.

const net = require('node:net')

function probeTarget(port, options = {}) {
  // The first request through a fresh tunnel can take several seconds (DHT
  // lookup); this runs in the background, so waiting is cheap.
  const timeoutMs = Number.isInteger(options.timeoutMs) ? options.timeoutMs : 8000
  const bannerWaitMs = Number.isInteger(options.bannerWaitMs) ? options.bannerWaitMs : 300

  return new Promise((resolve) => {
    let settled = false
    let received = Buffer.alloc(0)

    const socket = net.connect({ host: '127.0.0.1', port })
    socket.setNoDelay(true)

    const finish = (kind) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.destroy()
      resolve(kind)
    }

    const timer = setTimeout(() => finish('unknown'), timeoutMs)

    socket.once('connect', () => {
      setTimeout(() => {
        if (settled) return
        socket.write('GET / HTTP/1.0\r\nHost: 127.0.0.1\r\nUser-Agent: p2pgate-probe\r\n\r\n')
      }, bannerWaitMs)
    })

    socket.on('data', (chunk) => {
      if (received.length < 2048) received = Buffer.concat([received, chunk]).subarray(0, 2048)
      const head = received.toString('latin1')
      if (head.startsWith('SSH-')) finish('ssh')
      else if (/^HTTP\/1\.[01] \d{3}/.test(head)) finish('http')
    })

    socket.once('error', () => finish('unknown'))
    socket.once('close', () => finish('unknown'))
  })
}

module.exports = { probeTarget }
