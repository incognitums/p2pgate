'use strict'

// Small HTTP/auth helpers shared by the server UI and the client UI.

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { timingSafeEqual } = require('node:crypto')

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

module.exports = { loadOrCreateToken, readJsonBody, safeEqual, tokenFrom }
