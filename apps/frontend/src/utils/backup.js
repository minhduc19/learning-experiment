// A backup is a ZIP file with every PDF and one annotations.json.
import { unzip, zip } from './zip.js'

const APP = 'pdf-annotator', VERSION = 1

// `entries` is [{ details, bytes }], as they are saved in the browser.
export function makeBackup(entries, now = new Date()) {
  const used = new Set(), files = []
  const documents = entries.map(({ details, bytes }) => {
    const base = details.name.replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().slice(0, 100) || 'document'
    let file = `files/${base}.pdf`.normalize('NFC')
    for (let i = 2; used.has(file.toLowerCase()); i++) file = `files/${base} (${i}).pdf`.normalize('NFC')
    used.add(file.toLowerCase())
    files.push([file, bytes])
    return { ...details, file }
  })
  const json = JSON.stringify({ app: APP, version: VERSION, created: now.toISOString(), documents })
  return zip([['annotations.json', new TextEncoder().encode(json)], ...files], now)
}

const list = value => Array.isArray(value) ? value : []
const point = value => Array.isArray(value) && value.length >= 2 && value.every(Number.isFinite)
const text = value => typeof value === 'string' ? value : ''
const picture = value => /^data:image\/png[;,]/.test(value) ? value : ''
function readMark(mark) {
  if (!mark || !Number.isInteger(mark.page) || mark.page < 1 || !list(mark.points).length || !mark.points.every(point)) return []
  const capture = mark.capture && { ...mark.capture, text: text(mark.capture.text), status: text(mark.capture.status), image: picture(mark.capture.image) }
  // Connected selections; see connect.js.
  const parts = list(mark.parts).filter(part => list(part?.points).length === 2 && part.points.every(point)).map(part => ({ ...part, text: text(part.text), image: picture(part.image) }))
  const { parts: _, ...rest } = mark
  return [{ ...rest, ...(parts.length > 1 && { parts }), mode: text(mark.mode), colour: text(mark.colour), answer: text(mark.answer), ink: list(mark.ink).filter(stroke => Array.isArray(stroke) && stroke.every(point)), ...(capture && { capture }) }]
}

// Tells whether two versions hold the same work. The page shown last does not count.
export function workOf({ marks, found }) {
  return JSON.stringify([list(marks).flatMap(readMark), Object.entries(found || {}).filter(([, entry]) => entry?.scanned)])
}
// Returns [{ details, bytes: () => … }].
export async function readBackup(blob) {
  const files = await unzip(blob)
  // The files are one folder down when the backup was unpacked and packed again.
  const name = [...files.keys()].find(name => /(^|\/)annotations\.json$/.test(name))
  let backup
  try { backup = JSON.parse(new TextDecoder().decode(await files.get(name)())) } catch { /* Explained below. */ }
  if (backup?.app !== APP || !Array.isArray(backup.documents)) throw new Error('This ZIP file is not a backup from this tool')
  if (backup.version > VERSION) throw new Error('This backup was made by a newer version of this tool')
  const folder = name.slice(0, -'annotations.json'.length)
  return backup.documents.map(({ file, ...details }) => {
    const bytes = files.get(folder + file)
    if (!bytes || !text(details.id) || !['words', 'rectangles'].includes(details.tool)) throw new Error('This backup is incomplete')
    const found = Object.entries(details.found || {}).filter(([, entry]) => Array.isArray(entry?.items))
    return { bytes, details: { ...details, name: text(details.name) || 'document.pdf', added: Number(details.added) || 0, openedAt: Number(details.openedAt) || 0, page: Number(details.page) || 1, marks: list(details.marks).flatMap(readMark), found: Object.fromEntries(found) } }
  })
}
