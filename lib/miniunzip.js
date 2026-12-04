// cr: Abdul MD
// lib/miniunzip.js — Chhota, limit wala ZIP reader (update upload ke liye)
'use strict'
const zlib = require('zlib')

function unzip(buf, { maxEntries = 6000, maxTotal = 150 * 1024 * 1024 } = {}) {
  const bad = (m) => { throw new Error('ZIP ghalat hai: ' + m) }
  let end = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break }
  }
  if (end < 0) bad('end record nahi mila')
  const count = buf.readUInt16LE(end + 10)
  if (count > maxEntries) bad('bohot zyada files')
  let off = buf.readUInt32LE(end + 16)
  let total = 0
  const out = []
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) bad('directory kharab')
    const flags = buf.readUInt16LE(off + 8)
    const method = buf.readUInt16LE(off + 10)
    const csize = buf.readUInt32LE(off + 20)
    const usize = buf.readUInt32LE(off + 24)
    const nlen = buf.readUInt16LE(off + 28)
    const skip = buf.readUInt16LE(off + 30) + buf.readUInt16LE(off + 32)
    const mode = buf.readUInt32LE(off + 38) >>> 16
    const local = buf.readUInt32LE(off + 42)
    const name = buf.toString('utf8', off + 46, off + 46 + nlen)
    off += 46 + nlen + skip
    if (name.endsWith('/') || (mode & 0o170000) === 0o120000) continue // folders aur symlinks skip
    if (flags & 1) bad('password wali zip support nahi')
    total += usize
    if (total > maxTotal) bad('size bohot bada hai')
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const raw = buf.subarray(start, start + csize)
    let data
    if (method === 0) data = Buffer.from(raw)
    else if (method === 8) data = zlib.inflateRawSync(raw, { maxOutputLength: usize + 1 })
    else bad('compression method support nahi')
    if (data.length !== usize) bad('file adhoori: ' + name)
    out.push({ name, data })
  }
  return out
}

module.exports = { unzip }
