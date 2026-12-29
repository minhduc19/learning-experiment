// PP-OCRv6 (small), run in this browser. It finds lines of text, then reads each one.
import { splitWords } from './splitWords'

const LINE = 48, LONGEST = 1280, SURE = 50
let worker, jobs = 0
const waiting = new Map()

function start() {
  worker = new Worker(new URL('./ppOcr.worker.js', import.meta.url), { type: 'module' })
  worker.onmessage = ({ data: { id, progress, result, problem } }) => {
    const job = waiting.get(id)
    if (progress !== undefined) return job.onProgress?.(progress)
    waiting.delete(id)
    if (problem) job.reject(new Error(problem))
    else job.resolve(result)
  }
  worker.onerror = event => {
    event.preventDefault?.()
    for (const job of waiting.values()) job.reject(new Error(event.message || 'PP-OCRv6 stopped'))
    waiting.clear()
    loaded.clear()
    worker.terminate()
    worker = undefined
  }
}
function ask(task, details = {}, onProgress) {
  if (!worker) start()
  return new Promise((resolve, reject) => {
    const id = ++jobs
    waiting.set(id, { resolve, reject, onProgress })
    worker.postMessage({ id, task, ...details })
  })
}
const loaded = new Set()
async function load(names, onProgress) {
  if (names.every(name => loaded.has(name))) return
  await ask('load', { names }, onProgress && (part => onProgress(part, 'Loading PP-OCRv6')))
  names.forEach(name => loaded.add(name))
}

function picture(width, height, draw) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  context.imageSmoothingQuality = 'high'
  draw(context)
  return context.getImageData(0, 0, width, height)
}
const readable = ({ data, width, height }) => ({ image: { data, width, height } })

async function findLines(image) {
  const ratio = Math.min(1, LONGEST / Math.max(image.width, image.height)) * Math.max(1, Math.min(4, 320 / Math.max(image.width, image.height)))
  const [width, height] = [image.width, image.height].map(side => Math.max(32, Math.round(side * ratio / 32) * 32))
  const boxes = await ask('detect', readable(picture(width, height, context => context.drawImage(image, 0, 0, width, height))))
  const x = image.width / width, y = image.height / height
  return boxes.map(box => ({ ...box, x: box.x * x, y: box.y * y, width: box.width * x, height: box.height * y }))
}
// Read one line, straightened and scaled to the height the model expects.
async function readBox(image, box) {
  const scale = LINE / box.height, width = Math.max(8, Math.min(3200, Math.ceil(box.width * scale)))
  const line = picture(width, LINE, context => {
    context.scale(width / box.width, scale)
    context.translate(box.width / 2, box.height / 2)
    context.rotate(-box.angle)
    context.drawImage(image, -box.x, -box.y)
  })
  return { ...await ask('read', readable(line)), line, box }
}
async function readLine(image, box) {
  const level = await readBox(image, box)
  if (box.height < box.width * 1.5) return level
  // Tall boxes hold either one letter or a line on its side.
  const side = await readBox(image, { ...box, width: box.height, height: box.width, angle: box.angle - Math.PI / 2 })
  return side.confidence > level.confidence && side.letters.length > 1 ? side : level
}

// Columns of a line that contain something other than its background.
function inkColumns({ data, width, height }) {
  const counts = new Map(), key = i => data[i] >> 4 << 8 | data[i + 1] >> 4 << 4 | data[i + 2] >> 4
  for (let i = 0; i < data.length; i += 4) counts.set(key(i), (counts.get(key(i)) || 0) + 1)
  const common = [...counts].reduce((a, b) => b[1] > a[1] ? b : a)[0], paper = [common >> 8, common >> 4 & 15, common & 15].map(v => v * 16 + 8)
  return Array.from({ length: width }, (_, x) => {
    for (let y = 4; y < height - 4; y++) {
      const i = (y * width + x) * 4
      if (Math.abs(data[i] - paper[0]) + Math.abs(data[i + 1] - paper[1]) + Math.abs(data[i + 2] - paper[2]) > 120) return true
    }
    return false
  })
}
// The widest blank stretch between two columns, or just the middle when there is none.
function gap(ink, from, to) {
  let best = [(from + to) / 2, (from + to) / 2], start = null
  for (let x = Math.ceil(from); x <= to + 1; x++) {
    if (x <= to && !ink[x]) start ??= x
    else if (start !== null) {
      if (x - start > best[1] - best[0]) best = [start, x]
      start = null
    }
  }
  return best
}
function wordsInLine({ letters, confidence, line, box }) {
  // A character can be more than one unit long, so note where each one starts.
  const starts = new Map()
  let text = ''
  letters.forEach((letter, i) => { starts.set(text.length, i); text += letter.text })
  const position = index => {
    while (!starts.has(index)) index--
    return letters[starts.get(index)].at * line.width
  }
  const words = splitWords(text), ink = inkColumns(line)
  const first = ink.indexOf(true), last = ink.lastIndexOf(true)
  const edges = [[0, Math.max(0, first)], ...words.slice(1).map((word, i) => gap(ink, position(words[i].index + words[i].text.length - 1), position(word.index))), [last < 0 ? line.width : last + 1, line.width]]
  return words.map((word, i) => {
    const from = edges[i][1], to = Math.max(from + 1, edges[i + 1][0]), cos = Math.cos(box.angle), sin = Math.sin(box.angle)
    const corners = [from, to].flatMap(x => [-.5, .5].map(down => {
      const across = (x / line.width - .5) * box.width, along = down * box.height
      return [box.x + across * cos - along * sin, box.y + across * sin + along * cos]
    }))
    const xs = corners.map(c => c[0]), ys = corners.map(c => c[1])
    return { text: word.text, confidence, bbox: { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) } }
  })
}
async function readLines(image, onProgress) {
  await load(['detect', 'read'], onProgress)
  onProgress?.(0)
  const boxes = await findLines(image), lines = []
  for (const [i, box] of boxes.entries()) {
    onProgress?.((i + 1) / (boxes.length + 1))
    const line = await readLine(image, box)
    if (line.confidence >= SURE) lines.push(line)
  }
  return lines
}

export const words = async (image, onProgress) => (await readLines(image, onProgress)).flatMap(wordsInLine)
const joined = lines => lines.map(line => line.letters.map(letter => letter.text).join('').trim()).filter(Boolean).join('\n')
export const text = async (image, onProgress) => joined(await readLines(image, onProgress))

// Handwriting of one line needs only the reading model.
export const prepare = onProgress => load(['read'], onProgress)

export const inkSizes = [['', LINE]]
export async function ink(image, lines) {
  if (lines > 1) {
    const found = await readLines(image)
    return { text: joined(found), confidence: found.reduce((sum, line) => sum + line.confidence, 0) / (found.length || 1) }
  }
  await prepare()
  const { letters, confidence } = await readBox(image, { x: image.width / 2, y: image.height / 2, width: image.width, height: image.height, angle: 0 })
  return { text: letters.map(letter => letter.text).join('').trim(), confidence }
}
