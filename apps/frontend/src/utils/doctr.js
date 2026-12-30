// docTR (PARSeq), run in this browser. It finds each word, then reads it.
import { inkWords } from './inkGaps'
import { drawBox, ocrClient, picture } from './ocrClient'

const PAGE = 1024, WIDTH = 128, HEIGHT = 32, SURE = 50
const { ask, load } = ocrClient('docTR', () => new Worker(new URL('./doctr.worker.js', import.meta.url), { type: 'module' }))

async function findWords(image) {
  // The page is centred on a square, as the model was trained.
  const scale = PAGE / Math.max(image.width, image.height), left = (PAGE - image.width * scale) / 2, top = (PAGE - image.height * scale) / 2
  const boxes = await ask('detect', { image: picture(PAGE, PAGE, context => {
    context.fillRect(0, 0, PAGE, PAGE)
    context.drawImage(image, left, top, image.width * scale, image.height * scale)
  }) })
  return boxes.map(box => ({ ...box, x: (box.x - left) / scale, y: (box.y - top) / scale, width: box.width / scale, height: box.height / scale }))
}
function readWord(image, box) {
  const scale = Math.min(WIDTH / box.width, HEIGHT / box.height), width = Math.max(1, Math.floor(box.width * scale)), height = Math.max(1, Math.floor(box.height * scale))
  return ask('read', { image: picture(WIDTH, HEIGHT, context => {
    context.fillRect(0, 0, WIDTH, HEIGHT)
    // Keep neighbouring words out of the black border.
    context.beginPath()
    context.rect(0, 0, width, height)
    context.clip()
    drawBox(context, image, box, 0, 0, width, height)
  }) })
}
async function readWords(image, onProgress) {
  await load(['detect', 'read'], onProgress)
  onProgress?.(0)
  const boxes = await findWords(image), found = []
  for (const [i, box] of boxes.entries()) {
    onProgress?.((i + 1) / (boxes.length + 1))
    const word = await readWord(image, box)
    if (word.text && word.confidence >= SURE) found.push({ ...word, box })
  }
  return found
}
export async function words(image, onProgress) {
  return (await readWords(image, onProgress)).map(({ text, confidence, box: { x, y, width, height, angle } }) => {
    const across = (Math.abs(Math.cos(angle)) * width + Math.abs(Math.sin(angle)) * height) / 2
    const down = (Math.abs(Math.sin(angle)) * width + Math.abs(Math.cos(angle)) * height) / 2
    return { text, confidence, bbox: { x0: x - across, y0: y - down, x1: x + across, y1: y + down } }
  })
}
// Words arrive line by line; a word further left starts a new line.
const joined = found => found.reduce((text, word, i) => text + (i ? word.box.x < found[i - 1].box.x ? '\n' : ' ' : '') + word.text, '')
export const text = async (image, onProgress) => joined(await readWords(image, onProgress))

// Handwriting needs only the reading model: its words are told apart by the gaps between them.
export const prepare = onProgress => load(['read'], onProgress)

export const inkSizes = [['', 48]]
export async function ink(image, { words }) {
  await prepare()
  const lines = inkWords(picture(image.width, image.height, context => context.drawImage(image, 0, 0)), words)
  let sum = 0, count = 0
  const read = []
  for (const line of lines) {
    const parts = []
    for (const box of line) {
      // Leave a little white around the letters.
      const { text, confidence } = await readWord(image, { ...box, width: box.width + 24, height: box.height + 24 })
      parts.push(text)
      sum += confidence
      count++
    }
    read.push(parts.join(' '))
  }
  return { text: read.join('\n').trim(), confidence: count ? sum / count : 0 }
}
