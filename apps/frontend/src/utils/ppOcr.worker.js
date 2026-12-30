// Runs PP-OCRv6 away from the page, so writing and scrolling stay smooth.
import detectUrl from '../assets/pp-ocrv6/detect.onnx?url'
import readUrl from '../assets/pp-ocrv6/read.onnx?url'
import list from '../assets/pp-ocrv6/characters.txt?raw'
import { onnx, serve } from './onnxWorker'
import { textBoxes } from './textBoxes'

const characters = ['', ...list.replace(/\n$/, '').split('\n'), ' ']
const { load, run } = onnx({ detect: { url: detectUrl, size: 9929594 }, read: { url: readUrl, size: 21234383 } })
const colours = { mean: [.5, .5, .5], deviation: [.5, .5, .5], blueFirst: true }

serve({
  load,
  async detect({ image }) {
    const { values, dims } = await run('detect', image, colours)
    return textBoxes(values, dims[3], dims[2])
  },
  // Each character comes with its position across the picture, from 0 to 1.
  async read({ image }) {
    const width = Math.max(320, image.width), { values, dims: [, steps, size] } = await run('read', image, { ...colours, paddedWidth: width })
    const letters = []
    let last = 0, sum = 0
    for (let step = 0; step < steps; step++) {
      let best = 0
      for (let i = 1; i < size; i++) if (values[step * size + i] > values[step * size + best]) best = i
      if (best && best !== last) {
        letters.push({ text: characters[best] ?? '', at: Math.min(1, (step + .5) / steps * width / image.width) })
        sum += values[step * size + best]
      }
      last = best
    }
    return { letters, confidence: letters.length ? sum / letters.length * 100 : 0 }
  },
})
