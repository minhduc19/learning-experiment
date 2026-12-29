import { Util } from 'pdfjs-dist'
import { screenshot } from './pdfRegion'

const measure = document.createElement('canvas').getContext('2d')
const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u
const segmenter = globalThis.Intl?.Segmenter && new Intl.Segmenter('zh', { granularity: 'word' })
const isWord = text => /[\p{L}\p{N}]/u.test(text)

// Split on spaces. Chinese and Japanese have none, so use the browser's word finder.
function split(text) {
  return [...text.matchAll(/\S+/g)].flatMap(({ 0: chunk, index }) => {
    if (!cjk.test(chunk)) return [{ text: chunk, index }]
    const parts = segmenter ? [...segmenter.segment(chunk)].map(s => ({ text: s.segment, index: s.index }))
      : [...chunk.matchAll(/./gu)].map(m => ({ text: m[0], index: m.index }))
    return parts.map(part => ({ text: part.text, index: index + part.index }))
  })
}

function union(a, b) {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y)
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y }
}

// Browsers measure text with a similar font, not always the PDF's own, so estimated
// edges can drift. Move them to the blank gaps in the rendered line of text.
function snapToGaps(image, scale, boxes, baseline, size) {
  const left = Math.max(0, Math.floor((boxes[0].x - size * .3) * scale))
  const right = Math.min(image.width, Math.ceil((boxes.at(-1).x + boxes.at(-1).width + size * .3) * scale))
  const top = Math.max(0, Math.floor((baseline - size * .75) * scale)), height = Math.floor(size * .73 * scale)
  if (right - left < 2 || height < 2 || top + height > image.height) return
  const { data } = image.getContext('2d').getImageData(left, top, right - left, height)
  const columns = right - left, counts = new Map()
  for (let i = 0; i < data.length; i += 4) {
    const key = data[i] >> 4 << 8 | data[i + 1] >> 4 << 4 | data[i + 2] >> 4
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  const common = [...counts].reduce((a, b) => b[1] > a[1] ? b : a)[0]
  const paper = [common >> 8, common >> 4 & 15, common & 15].map(v => v * 16 + 8)
  const gaps = []
  for (let x = 0, start = 0; x <= columns; x++) {
    let ink = x === columns
    for (let y = 0; !ink && y < height; y++) {
      const i = (y * columns + x) * 4
      ink = Math.abs(data[i] - paper[0]) + Math.abs(data[i + 1] - paper[1]) + Math.abs(data[i + 2] - paper[2]) > 120
    }
    if (ink) {
      if (x > start) gaps.push({ start: (left + start) / scale, end: (left + x) / scale })
      start = x + 1
    }
  }
  const distance = (gap, x) => Math.max(0, gap.start - x, x - gap.end)
  const guesses = [...boxes, null].map((next, k) => {
    const before = boxes[k - 1]
    return !before ? next.x : !next ? before.x + before.width : (before.x + before.width + next.x) / 2
  })
  // A line's widest inner gaps are normally its spaces, one per word boundary.
  const inner = gaps.filter(gap => gap.start > guesses[0] + size * .1 && gap.end < guesses.at(-1) - size * .1)
    .sort((a, b) => b.end - b.start - a.end + a.start).slice(0, boxes.length - 1).sort((a, b) => a.start - b.start)
  const spaces = inner.length === boxes.length - 1 && inner.every((gap, i) => distance(gap, guesses[i + 1]) < size) ? inner : null
  let after = -Infinity
  for (let k = 0; k <= boxes.length; k++) {
    const before = boxes[k - 1], next = boxes[k], guess = guesses[k]
    // Prefer wide gaps near the estimate; letter gaps are much narrower.
    const score = gap => Math.min(gap.end - gap.start, size * .5) * 2 - distance(gap, guess)
    const nearby = gaps.filter(gap => gap.start > after && gap.end - gap.start > size * .08
      && distance(gap, guess) < size * .6)
    const gap = (before && next && spaces?.[k - 1]) || nearby.reduce((a, b) => !a || score(b) > score(a) ? b : a, null)
    if (!gap) continue
    after = gap.start
    if (before && gap.start > before.x) before.width = gap.start - before.x
    if (next && gap.end < next.x + next.width) { next.width += next.x - gap.end; next.x = gap.end }
  }
}

// Words and positions stored in the PDF itself, in page coordinates.
export async function embeddedWords(pdfPage) {
  const viewport = pdfPage.getViewport({ scale: 1 })
  const [content, image] = await Promise.all([pdfPage.getTextContent(),
    screenshot(pdfPage, { x: 0, y: 0, width: viewport.width, height: viewport.height })])
  const scale = image.width / viewport.width
  const words = []
  let open = false // The previous item ended mid-word, so the next may continue it.
  for (const item of content.items) {
    if (item.str) {
      const style = content.styles[item.fontName] || {}
      const [a, b, c, d, e, f] = Util.transform(viewport.transform, item.transform)
      const along = Math.hypot(a, b) || 1, up = Math.hypot(c, d) || 1
      const length = item.width * viewport.userUnit, size = up
      const top = size * Math.min(1, style.ascent || .9), bottom = size * Math.max(-.35, style.descent || -.22)
      measure.font = `40px "${item.fontName}", ${style.fontFamily || 'sans-serif'}`
      const total = measure.measureText(item.str).width || 1
      const at = index => measure.measureText(item.str.slice(0, index)).width / total * length
      const parts = split(item.str).map(part => {
        const corners = [[at(part.index), top], [at(part.index + part.text.length), top], [at(part.index), bottom], [at(part.index + part.text.length), bottom]]
          .map(([t, u]) => [e + a / along * t + c / up * u, f + b / along * t + d / up * u])
        const xs = corners.map(p => p[0]), ys = corners.map(p => p[1])
        const box = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
        return { ...part, box, estimate: { ...box } }
      })
      const horizontal = a > 0 && Math.abs(b) < along * .01 && !style.vertical
      if (parts.length && horizontal && !cjk.test(item.str)) snapToGaps(image, scale, parts.map(part => part.box), f, size)
      parts.forEach((part, i) => {
        const { box } = part, last = words.at(-1)
        // A font change can split one word into two items.
        if (i === 0 && open && part.index === 0 && last && !cjk.test(part.text) && !cjk.test(last.text) && touching(last.estimate, part.estimate, size)) {
          last.text += part.text
          last.box = union(last.box, box)
          last.estimate = union(last.estimate, part.estimate)
        } else words.push({ text: part.text, box, estimate: part.estimate })
      })
      open = !/\s$/.test(item.str)
    }
    if (item.hasEOL) open = false
  }
  return words.map(({ text, box }) => ({ text, box })).filter(word => isWord(word.text) && word.box.width > 0
    && word.box.x < viewport.width && word.box.y < viewport.height && word.box.x + word.box.width > 0 && word.box.y + word.box.height > 0)
}

function touching(a, b, size) {
  const gapX = Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width)
  const gapY = Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height)
  return gapX < size * .15 && gapY < size * .15
}

// Words read from the page image, for scans and pages with unusable text.
export async function scannedWords(pdfPage, onProgress) {
  const { width, height } = pdfPage.getViewport({ scale: 1 })
  const [image, { recogniseWords }] = await Promise.all([screenshot(pdfPage, { x: 0, y: 0, width, height }), import('./ocr')])
  const scale = image.width / width
  return (await recogniseWords(image, onProgress))
    .filter(word => isWord(word.text) && word.confidence >= 30)
    .map(({ text, bbox }) => ({ text, box: { x: bbox.x0 / scale, y: bbox.y0 / scale, width: (bbox.x1 - bbox.x0) / scale, height: (bbox.y1 - bbox.y0) / scale } }))
}
