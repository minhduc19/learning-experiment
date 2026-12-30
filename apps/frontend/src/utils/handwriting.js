import { matches } from './answers'
import { inkRows, joinRows } from './inkRows'
import { loadEngine } from './ocr'

function draw(strokes, lineHeight, lines) {
  const height = lineHeight * (lines > 1 ? lines * 1.3 : 1)
  const points = strokes.flat(), xs = points.map(p => p[0]), ys = points.map(p => p[1])
  const left = Math.min(...xs), top = Math.min(...ys)
  const inkWidth = Math.max(...xs) - left, inkHeight = Math.max(...ys) - top
  const scale = Math.min(height / Math.max(inkHeight, inkWidth / 40, 1), 3000 / Math.max(inkWidth, 1))
  const margin = 24, canvas = document.createElement('canvas')
  canvas.width = Math.ceil(inkWidth * scale) + margin * 2
  canvas.height = Math.ceil(inkHeight * scale) + margin * 2
  const context = canvas.getContext('2d')
  context.fillStyle = 'white'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.lineWidth = Math.max(2, lineHeight * .08)
  context.lineCap = context.lineJoin = 'round'
  for (const stroke of strokes) {
    context.beginPath()
    stroke.forEach(([x, y], i) => context[i ? 'lineTo' : 'moveTo']((x - left) * scale + margin, (y - top) * scale + margin))
    context.stroke()
  }
  return canvas
}

// Gaps in handwriting are too uneven to count a missing or extra space as a mistake.
const unspaced = text => text.replace(/\s+/g, '')

// Returns the text read from the ink and whether any reading matches what is expected.
// `width` is the width of the pad it was written on. Stops early once `wanted` says the ink has changed.
export async function readInk(strokes, width, expected, engineId, onProgress, wanted = () => true) {
  const engine = await loadEngine(engineId)
  await engine.prepare(onProgress)
  const words = expected.trim().split('\n').map(line => line.trim().split(/\s+/).length), lines = words.length, oneWord = lines === 1 && words[0] === 1
  // One line of text may have been wrapped to fit the pad.
  const rows = lines === 1 ? inkRows(strokes, width) : []
  const versions = rows.length > 1 ? [joinRows(rows, oneWord ? .15 : .6), strokes] : [strokes]
  let best = { text: '', confidence: -1, correct: false }
  for (const ink of versions) for (const [layout, height] of engine.inkSizes) {
    if (!wanted()) return best
    const image = draw(ink, height, lines)
    const reading = await engine.ink(image, { lines, words }, layout)
    // Gaps between hand-printed letters are not word breaks.
    const text = oneWord ? reading.text.replace(/\s+/g, '') : reading.text
    if (matches(unspaced(text), unspaced(expected))) return { text, correct: true }
    if (text && reading.confidence > best.confidence) best = { text, confidence: reading.confidence, correct: false }
  }
  return best
}
