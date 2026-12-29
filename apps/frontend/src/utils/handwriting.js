import { matches } from './answers'
import { recogniseHandwriting } from './ocr'

// The same ink can read differently at different sizes, so try several.
const attempts = [[7, 64], [8, 100], [7, 32], [8, 48]]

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

// Returns the text read from the ink and whether any reading matches what is expected.
export async function readInk(strokes, expected) {
  const lines = expected.trim().split('\n').length, oneWord = !/\s/.test(expected.trim())
  let best = { text: '', confidence: -1 }
  for (const [layout, height] of attempts) {
    const image = draw(strokes, height, lines)
    const reading = await recogniseHandwriting(image, lines > 1 ? 6 : layout)
    // Gaps between hand-printed letters are not word breaks.
    const text = oneWord ? reading.text.replace(/\s+/g, '') : reading.text
    if (matches(text, expected)) return { text, correct: true }
    if (text && reading.confidence > best.confidence) best = { text, confidence: reading.confidence }
  }
  return { text: best.text, correct: false }
}
