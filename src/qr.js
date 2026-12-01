'use strict'

// Small, dependency-free QR Code encoder.
//
// Byte mode, error correction level L, versions 1-15 (up to 523 bytes) which is
// plenty for p2pgate share links. The PWA UI loads this file directly so the
// phone can draw a QR without any native package (qrencode is not packaged for
// Termux) and without a network round trip.

const SPECS = [
  null,
  { ec: 7, blocks: [[1, 19]] },
  { ec: 10, blocks: [[1, 34]] },
  { ec: 15, blocks: [[1, 55]] },
  { ec: 20, blocks: [[1, 80]] },
  { ec: 26, blocks: [[1, 108]] },
  { ec: 18, blocks: [[2, 68]] },
  { ec: 20, blocks: [[2, 78]] },
  { ec: 24, blocks: [[2, 97]] },
  { ec: 30, blocks: [[2, 116]] },
  { ec: 18, blocks: [[2, 68], [2, 69]] },
  { ec: 20, blocks: [[4, 81]] },
  { ec: 24, blocks: [[2, 92], [2, 93]] },
  { ec: 26, blocks: [[4, 107]] },
  { ec: 30, blocks: [[3, 115], [1, 116]] },
  { ec: 22, blocks: [[5, 87], [1, 88]] }
]

const ALIGN = [
  null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38],
  [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58],
  [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70]
]

const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)

for (let i = 0, x = 1; i < 255; i++) {
  GF_EXP[i] = x
  GF_LOG[x] = i
  x <<= 1
  if (x & 0x100) x ^= 0x11d
}
for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]

function gfMul (a, b) {
  if (a === 0 || b === 0) return 0
  return GF_EXP[GF_LOG[a] + GF_LOG[b]]
}

function rsGenerator (degree) {
  let poly = [1]
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0)
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j]
      next[j + 1] ^= gfMul(poly[j], GF_EXP[i])
    }
    poly = next
  }
  return poly
}

function rsEncode (data, degree) {
  const gen = rsGenerator(degree)
  const rem = new Uint8Array(degree)
  for (const byte of data) {
    const factor = byte ^ rem[0]
    rem.copyWithin(0, 1)
    rem[degree - 1] = 0
    if (factor !== 0) {
      for (let i = 0; i < degree; i++) rem[i] ^= gfMul(gen[i + 1], factor)
    }
  }
  return rem
}

function dataCodewords (version) {
  return SPECS[version].blocks.reduce((sum, [count, size]) => sum + count * size, 0)
}

function encodeUtf8 (text) {
  if (typeof TextEncoder === 'function') return Array.from(new TextEncoder().encode(text))
  const out = []
  for (const char of text) {
    let code = char.codePointAt(0)
    if (code < 0x80) out.push(code)
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
    else if (code < 0x10000) out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
    else {
      out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
    }
  }
  return out
}

function pickVersion (byteLength) {
  for (let version = 1; version < SPECS.length; version++) {
    const countBits = version < 10 ? 8 : 16
    if (4 + countBits + byteLength * 8 <= dataCodewords(version) * 8) return version
  }
  return 0
}

function buildData (bytes, version) {
  const capacity = dataCodewords(version) * 8
  const bits = []
  const push = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1)
  }

  push(4, 4)
  push(bytes.length, version < 10 ? 8 : 16)
  for (const byte of bytes) push(byte, 8)

  for (let i = 0; i < Math.min(4, capacity - bits.length); i++) bits.push(0)
  while (bits.length % 8 !== 0) bits.push(0)

  const words = []
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j]
    words.push(byte)
  }
  for (let pad = 0; words.length < dataCodewords(version); pad++) {
    words.push(pad % 2 === 0 ? 0xec : 0x11)
  }
  return words
}

function interleave (words, version) {
  const spec = SPECS[version]
  const blocks = []
  const correction = []
  let offset = 0

  for (const [count, size] of spec.blocks) {
    for (let i = 0; i < count; i++) {
      const data = words.slice(offset, offset + size)
      offset += size
      blocks.push(data)
      correction.push(rsEncode(data, spec.ec))
    }
  }

  const out = []
  const longest = Math.max(...blocks.map((block) => block.length))
  for (let i = 0; i < longest; i++) {
    for (const block of blocks) if (i < block.length) out.push(block[i])
  }
  for (let i = 0; i < spec.ec; i++) {
    for (const ec of correction) out.push(ec[i])
  }
  return out
}

function maskBit (mask, x, y) {
  switch (mask) {
    case 0: return (x + y) % 2 === 0
    case 1: return y % 2 === 0
    case 2: return x % 3 === 0
    case 3: return (x + y) % 3 === 0
    case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0
    case 5: return ((x * y) % 2) + ((x * y) % 3) === 0
    case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0
    default: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0
  }
}

function bchFormat (mask) {
  const data = (1 << 3) | mask // level L = 01
  let rem = data
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
  return ((data << 10) | rem) ^ 0x5412
}

function versionBits (version) {
  let rem = version
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25)
  return (version << 12) | rem
}

function buildMatrix (version, words) {
  const size = version * 4 + 17
  const modules = Array.from({ length: size }, () => new Uint8Array(size))
  const reserved = Array.from({ length: size }, () => new Uint8Array(size))

  const set = (x, y, dark) => {
    modules[y][x] = dark ? 1 : 0
    reserved[y][x] = 1
  }

  // Timing patterns first; finder patterns overwrite their edges.
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0)
    set(i, 6, i % 2 === 0)
  }

  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx
        const y = cy + dy
        if (x < 0 || y < 0 || x >= size || y >= size) continue
        const dist = Math.max(Math.abs(dx), Math.abs(dy))
        set(x, y, dist !== 2 && dist !== 4)
      }
    }
  }

  finder(3, 3)
  finder(size - 4, 3)
  finder(3, size - 4)

  const centers = ALIGN[version]
  for (const cx of centers) {
    for (const cy of centers) {
      const corner = (cx === 6 && cy === 6) ||
        (cx === 6 && cy === size - 7) ||
        (cx === size - 7 && cy === 6)
      if (corner) continue
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
        }
      }
    }
  }

  const drawFormat = (mask) => {
    const bits = bchFormat(mask)
    const bit = (i) => ((bits >>> i) & 1) === 1
    for (let i = 0; i <= 5; i++) set(8, i, bit(i))
    set(8, 7, bit(6))
    set(8, 8, bit(7))
    set(7, 8, bit(8))
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i))
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i))
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i))
    set(8, size - 8, true)
  }

  drawFormat(0)

  if (version >= 7) {
    const bits = versionBits(version)
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1
      const a = size - 11 + (i % 3)
      const b = Math.floor(i / 3)
      set(a, b, dark)
      set(b, a, dark)
    }
  }

  let index = 0
  const total = words.length * 8
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    const upward = ((right + 1) & 2) === 0
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j
        const y = upward ? size - 1 - vert : vert
        if (reserved[y][x]) continue
        if (index < total) {
          modules[y][x] = (words[index >>> 3] >>> (7 - (index & 7))) & 1
          index++
        }
      }
    }
  }

  return { size, modules, reserved, drawFormat }
}

function penalty (modules) {
  const size = modules.length
  let score = 0

  const lines = []
  for (let y = 0; y < size; y++) lines.push(modules[y])
  for (let x = 0; x < size; x++) {
    const column = new Uint8Array(size)
    for (let y = 0; y < size; y++) column[y] = modules[y][x]
    lines.push(column)
  }

  for (const line of lines) {
    let run = 1
    for (let i = 1; i < size; i++) {
      if (line[i] === line[i - 1]) run++
      else {
        if (run >= 5) score += 3 + (run - 5)
        run = 1
      }
    }
    if (run >= 5) score += 3 + (run - 5)

    for (let i = 0; i + 11 <= size; i++) {
      const window = line.subarray(i, i + 11).join('')
      if (window === '10111010000' || window === '00001011101') score += 40
    }
  }

  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const value = modules[y][x]
      if (value === modules[y][x + 1] && value === modules[y + 1][x] && value === modules[y + 1][x + 1]) {
        score += 3
      }
    }
  }

  let dark = 0
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) dark += modules[y][x]
  }
  const percent = (dark * 100) / (size * size)
  score += Math.floor(Math.abs(percent - 50) / 5) * 10

  return score
}

function qrMatrix (text) {
  const bytes = encodeUtf8(String(text))
  const version = pickVersion(bytes.length)
  if (version === 0) return null

  const words = interleave(buildData(bytes, version), version)
  const { size, modules, reserved, drawFormat } = buildMatrix(version, words)

  let best = null
  let bestScore = Infinity

  for (let mask = 0; mask < 8; mask++) {
    const candidate = modules.map((row) => Uint8Array.from(row))
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (!reserved[y][x] && maskBit(mask, x, y)) candidate[y][x] ^= 1
      }
    }

    const bits = bchFormat(mask)
    const bit = (i) => ((bits >>> i) & 1) === 1
    const place = (x, y, dark) => { candidate[y][x] = dark ? 1 : 0 }
    for (let i = 0; i <= 5; i++) place(8, i, bit(i))
    place(8, 7, bit(6))
    place(8, 8, bit(7))
    place(7, 8, bit(8))
    for (let i = 9; i < 15; i++) place(14 - i, 8, bit(i))
    for (let i = 0; i < 8; i++) place(size - 1 - i, 8, bit(i))
    for (let i = 8; i < 15; i++) place(8, size - 15 + i, bit(i))
    place(8, size - 8, true)

    const score = penalty(candidate)
    if (score < bestScore) {
      bestScore = score
      best = candidate
    }
  }

  return best || modules
}

function qrSvg (text, options) {
  const matrix = qrMatrix(text)
  if (!matrix) return null
  const opts = options || {}
  const margin = Number.isInteger(opts.margin) ? opts.margin : 4
  const dark = opts.dark || '#000000'
  const light = opts.light || '#ffffff'
  const size = matrix.length + margin * 2
  let path = ''

  for (let y = 0; y < matrix.length; y++) {
    for (let x = 0; x < matrix.length; x++) {
      if (matrix[y][x]) path += 'M' + (x + margin) + ' ' + (y + margin) + 'h1v1h-1z'
    }
  }

  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + ' ' + size +
    '" shape-rendering="crispEdges"><rect width="' + size + '" height="' + size +
    '" fill="' + light + '"/><path d="' + path + '" fill="' + dark + '"/></svg>'
}

if (typeof module === 'object' && module.exports) {
  module.exports = { qrMatrix, qrSvg }
}
