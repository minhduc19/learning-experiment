// Just enough ZIP to write a backup and read it again, also after another app has repacked it.
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n
})
function crc32(bytes) {
  let crc = ~0
  for (let i = 0; i < bytes.length; i++) crc = TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8)
  return ~crc >>> 0
}
const LIMIT = 0xffffffff, UTF8 = 0x0800
function record(size, fields) {
  const bytes = new Uint8Array(size), view = new DataView(bytes.buffer)
  for (const [at, length, value] of fields) length === 2 ? view.setUint16(at, value, true) : view.setUint32(at, value, true)
  return bytes
}

// `entries` is [name, bytes] pairs. PDFs are already compressed, so nothing is compressed again.
export function zip(entries, now = new Date()) {
  const time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1
  const day = (now.getFullYear() - 1980) << 9 | (now.getMonth() + 1) << 5 | now.getDate()
  const parts = [], index = []
  let at = 0
  for (const [name, bytes] of entries) {
    const label = new TextEncoder().encode(name), crc = crc32(bytes)
    const shared = start => [[start, 2, 20], [start + 2, 2, UTF8], [start + 6, 2, time], [start + 8, 2, day], [start + 10, 4, crc], [start + 14, 4, bytes.length], [start + 18, 4, bytes.length], [start + 22, 2, label.length]]
    index.push(record(46, [[0, 4, 0x02014b50], [4, 2, 20], ...shared(6), [42, 4, at]]), label)
    parts.push(record(30, [[0, 4, 0x04034b50], ...shared(4)]), label, bytes)
    at += 30 + label.length + bytes.length
  }
  const size = index.reduce((sum, part) => sum + part.length, 0)
  if (at + size > LIMIT) throw new Error('The backup would be larger than 4 GB')
  const end = record(22, [[0, 4, 0x06054b50], [8, 2, entries.length], [10, 2, entries.length], [12, 4, size], [16, 4, at]])
  return new Blob([...parts, ...index, end], { type: 'application/zip' })
}

const part = async (file, from, to) => new DataView(await file.slice(from, to).arrayBuffer())
// Returns a map of name → function that reads that file.
export async function unzip(file) {
  const from = Math.max(0, file.size - 65557), tail = await part(file, from, file.size)
  let end = tail.byteLength - 22
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error('This is not a ZIP file')
  const start = tail.getUint32(end + 16, true), index = await part(file, start, start + tail.getUint32(end + 12, true)), files = new Map()
  for (let at = 0, left = tail.getUint16(end + 10, true); left; left--) {
    if (index.getUint32(at, true) !== 0x02014b50) throw new Error('This ZIP file is damaged')
    const [method, crc, packed, size, label, extra, comment, offset] = [[10, 2], [16, 4], [20, 4], [24, 4], [28, 2], [30, 2], [32, 2], [42, 4]]
      .map(([field, length]) => length === 2 ? index.getUint16(at + field, true) : index.getUint32(at + field, true))
    const name = new TextDecoder().decode(new Uint8Array(index.buffer, at + 46, label)).normalize('NFC')
    files.set(name, async () => {
      const header = await part(file, offset, offset + 30), data = offset + 30 + header.getUint16(26, true) + header.getUint16(28, true)
      let body = file.slice(data, data + packed)
      if (method === 8) body = await new Response(body.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob()
      else if (method) throw new Error('This kind of ZIP file is not supported')
      const bytes = new Uint8Array(await body.arrayBuffer())
      if (bytes.length !== size || crc32(bytes) !== crc) throw new Error(`“${name}” in this ZIP file is damaged`)
      return bytes
    })
    at += 46 + label + extra + comment
  }
  return files
}
