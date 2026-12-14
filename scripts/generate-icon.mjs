import { mkdirSync, writeFileSync } from 'fs'
import { resolve } from 'path'
import zlib from 'zlib'

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

function renderLogoRgba(size) {
  const rgba = Buffer.alloc(size * size * 4)
  const cx = (size - 1) / 2
  const cy = (size - 1) / 2
  const outerR = size * 0.45
  const ringOuter = size * 0.31
  const ringInner = size * 0.21
  const coreR = size * 0.12

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4
      const dx = x - cx
      const dy = y - cy
      const dist = Math.sqrt(dx * dx + dy * dy)

      // Rounded dark obsidian disc background
      if (dist <= outerR) {
        rgba[idx] = 15
        rgba[idx + 1] = 23
        rgba[idx + 2] = 42
        rgba[idx + 3] = dist > outerR - 1.5 ? Math.round(255 * Math.max(0, (outerR - dist) / 1.5)) : 255

        // Sky-blue outer acoustic ring
        if (dist <= ringOuter && dist >= ringInner) {
          rgba[idx] = 56
          rgba[idx + 1] = 189
          rgba[idx + 2] = 248
          rgba[idx + 3] = 255
        } else if (dist <= coreR) {
          // Emerald center status core
          rgba[idx] = 16
          rgba[idx + 1] = 185
          rgba[idx + 2] = 129
          rgba[idx + 3] = 255
        }
      } else {
        rgba[idx] = 0
        rgba[idx + 1] = 0
        rgba[idx + 2] = 0
        rgba[idx + 3] = 0
      }
    }
  }
  return rgba
}

function encodePng(size, rgba) {
  const raw = Buffer.alloc(size * (1 + size * 4))
  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4)
    raw[rowStart] = 0 // filter none
    rgba.copy(raw, rowStart + 1, y * size * 4, (y + 1) * size * 4)
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const idat = zlib.deflateSync(raw)
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

function encodeBmpDibEntry(size, rgba) {
  // 40-byte BITMAPINFOHEADER + BGRA bottom-up pixels + 1bpp AND mask
  const headerSize = 40
  const pixelBytes = size * size * 4
  const maskStride = Math.ceil(size / 32) * 4
  const maskBytes = maskStride * size
  const buf = Buffer.alloc(headerSize + pixelBytes + maskBytes)

  buf.writeUInt32LE(headerSize, 0)
  buf.writeInt32LE(size, 4)
  buf.writeInt32LE(size * 2, 8) // height * 2 for XOR + AND mask
  buf.writeUInt16LE(1, 12) // planes
  buf.writeUInt16LE(32, 14) // bpp
  buf.writeUInt32LE(0, 16) // BI_RGB
  buf.writeUInt32LE(pixelBytes + maskBytes, 20)

  let offset = headerSize
  for (let y = size - 1; y >= 0; y--) {
    for (let x = 0; x < size; x++) {
      const src = (y * size + x) * 4
      buf[offset++] = rgba[src + 2] // B
      buf[offset++] = rgba[src + 1] // G
      buf[offset++] = rgba[src] // R
      buf[offset++] = rgba[src + 3] // A
    }
  }
  return buf
}

function buildIco(sizes) {
  const entries = sizes.map((s) => {
    const rgba = renderLogoRgba(s)
    const data = s >= 256 ? encodePng(s, rgba) : encodeBmpDibEntry(s, rgba)
    return { size: s, data }
  })

  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2) // ICO
  header.writeUInt16LE(entries.length, 4)

  const dirEntries = []
  let offset = 6 + entries.length * 16
  for (const e of entries) {
    const dir = Buffer.alloc(16)
    dir[0] = e.size >= 256 ? 0 : e.size
    dir[1] = e.size >= 256 ? 0 : e.size
    dir[2] = 0
    dir[3] = 0
    dir.writeUInt16LE(1, 4)
    dir.writeUInt16LE(32, 6)
    dir.writeUInt32LE(e.data.length, 8)
    dir.writeUInt32LE(offset, 12)
    dirEntries.push(dir)
    offset += e.data.length
  }

  return Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.data)])
}

const buildDir = resolve('build')
mkdirSync(buildDir, { recursive: true })

const png256 = encodePng(256, renderLogoRgba(256))
writeFileSync(resolve(buildDir, 'icon.png'), png256)

const ico = buildIco([16, 32, 48, 256])
writeFileSync(resolve(buildDir, 'icon.ico'), ico)
console.log('Generated build/icon.png and build/icon.ico')
