// Runs PP-OCRv6 away from the page, so writing and scrolling stay smooth.
import * as ort from 'onnxruntime-web/wasm'
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import detectUrl from '../assets/pp-ocrv6/detect.onnx?url'
import readUrl from '../assets/pp-ocrv6/read.onnx?url'
import list from '../assets/pp-ocrv6/characters.txt?raw'
import { textBoxes } from './textBoxes'

// More threads need HTTPS and special headers.
ort.env.wasm.numThreads = 1
ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href }

const characters = ['', ...list.replace(/\n$/, '').split('\n'), ' ']
// Sizes are listed because servers do not always tell them for compressed files.
const models = { detect: { url: detectUrl, size: 9929594 }, read: { url: readUrl, size: 21234383 } }
const sessions = {}

async function download({ url, size }, onProgress) {
  const response = await fetch(url)
  if (!response.ok) throw new Error('The OCR model could not be downloaded')
  const bytes = new Uint8Array(size), reader = response.body.getReader()
  let at = 0
  for (let part; !(part = await reader.read()).done; at += part.value.length) {
    bytes.set(part.value, at)
    onProgress((at + part.value.length) / size)
  }
  if (at !== size) throw new Error('The OCR model download was incomplete')
  return bytes
}
function session(name, onProgress = () => {}) {
  sessions[name] ||= download(models[name], onProgress).then(bytes => ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] }))
  sessions[name].catch(() => { delete sessions[name] })
  return sessions[name]
}
async function infer(name, { data, width, height }, paddedWidth = width) {
  const engine = await session(name), plane = paddedWidth * height, input = new Float32Array(plane * 3)
  // The models expect blue, green, red, each from -1 to 1.
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 3; c++) {
    input[(2 - c) * plane + y * paddedWidth + x] = data[(y * width + x) * 4 + c] / 127.5 - 1
  }
  const output = (await engine.run({ [engine.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, height, paddedWidth]) }))[engine.outputNames[0]]
  const result = { values: output.data, dims: output.dims }
  return result
}

const tasks = {
  async load({ names }, onProgress) {
    const total = names.reduce((sum, name) => sum + models[name].size, 0), done = {}
    await Promise.all(names.map(name => session(name, part => {
      done[name] = part * models[name].size
      onProgress(Object.values(done).reduce((a, b) => a + b) / total)
    })))
  },
  async detect({ image }) {
    const { values, dims } = await infer('detect', image)
    return textBoxes(values, dims[3], dims[2])
  },
  // Each character comes with its position across the picture, from 0 to 1.
  async read({ image }) {
    const width = Math.max(320, image.width), { values, dims: [, steps, size] } = await infer('read', image, width)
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
}

let queue = Promise.resolve()
self.onmessage = ({ data: { id, task, ...details } }) => {
  queue = queue.then(async () => {
    try {
      const result = await tasks[task](details, progress => self.postMessage({ id, progress }))
      self.postMessage({ id, result })
    } catch (problem) { self.postMessage({ id, problem: String(problem?.message || problem) }) }
  })
}
