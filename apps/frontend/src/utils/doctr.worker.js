// Runs docTR away from the page, so writing and scrolling stay smooth.
import detectUrl from '../assets/doctr/detect.onnx?url'
import readUrl from '../assets/doctr/read.onnx?url'
import { onnx, serve } from './onnxWorker'
import { textBoxes } from './textBoxes'

// The characters the reading model knows, in its own order. The entry after the last one ends a word.
const characters = [...'0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~°£€¥¢฿àâéèêëîïôùûüçÀÂÉÈÊËÎÏÔÙÛÜÇ']
const { load, run } = onnx({ detect: { url: detectUrl, size: 16076965 }, read: { url: readUrl, size: 34377281 } })

serve({
  load,
  async detect({ image }) {
    const { values, dims } = await run('detect', image, { mean: [.798, .785, .772], deviation: [.264, .2749, .287] })
    return textBoxes(values.map(value => 1 / (1 + Math.exp(-value))), dims[3], dims[2], { grow: 1.5, thicken: false, sure: .45, smallest: 2 })
  },
  async read({ image }) {
    const { values, dims: [, steps, size] } = await run('read', image, { mean: [.694, .695, .693], deviation: [.299, .296, .301] })
    let text = '', sum = 0
    for (let step = 0; step < steps; step++) {
      const scores = values.subarray(step * size, (step + 1) * size)
      let best = 0
      for (let i = 1; i < size; i++) if (scores[i] > scores[best]) best = i
      if (best >= characters.length) break
      text += characters[best]
      sum += 1 / scores.reduce((total, score) => total + Math.exp(score - scores[best]), 0)
    }
    return { text, confidence: text ? sum / [...text].length * 100 : 0 }
  },
})
