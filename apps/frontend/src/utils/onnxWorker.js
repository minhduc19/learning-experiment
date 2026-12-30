// Shared by the OCR workers: downloads ONNX models, runs them and answers the page's requests.
import * as ort from 'onnxruntime-web/wasm'
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'

// More threads need HTTPS and special headers.
ort.env.wasm.numThreads = 1
ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href }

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

// `models` is name → { url, size }. Sizes are listed because servers do not always tell them for compressed files.
export function onnx(models) {
  const sessions = {}
  function session(name, onProgress = () => {}) {
    sessions[name] ||= download(models[name], onProgress).then(bytes => ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] }))
    sessions[name].catch(() => { delete sessions[name] })
    return sessions[name]
  }
  return {
    async load({ names }, onProgress) {
      const total = names.reduce((sum, name) => sum + models[name].size, 0), done = {}
      await Promise.all(names.map(name => session(name, part => {
        done[name] = part * models[name].size
        onProgress(Object.values(done).reduce((a, b) => a + b) / total)
      })))
    },
    // Colours are scaled to 0–1, then shifted by `mean` and divided by `deviation`, as each model was trained.
    async run(name, { data, width, height }, { mean, deviation, blueFirst = false, paddedWidth = width }) {
      const engine = await session(name), plane = paddedWidth * height, input = new Float32Array(plane * 3)
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 3; c++) {
        input[(blueFirst ? 2 - c : c) * plane + y * paddedWidth + x] = (data[(y * width + x) * 4 + c] / 255 - mean[c]) / deviation[c]
      }
      const output = (await engine.run({ [engine.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, height, paddedWidth]) }))[engine.outputNames[0]]
      return { values: output.data, dims: output.dims }
    },
  }
}

// Answer requests one at a time.
export function serve(tasks) {
  let queue = Promise.resolve()
  self.onmessage = ({ data: { id, task, ...details } }) => {
    queue = queue.then(async () => {
      try {
        const result = await tasks[task](details, progress => self.postMessage({ id, progress }))
        self.postMessage({ id, result })
      } catch (problem) { self.postMessage({ id, problem: String(problem?.message || problem) }) }
    })
  }
}
