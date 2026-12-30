// Text recognition for scanned pages and handwriting. The engine starts on first
// use and is served from this site, so page images never leave the browser.
import { createWorker } from 'tesseract.js'
import workerPath from 'tesseract.js/dist/worker.min.js?url'
import corePath from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url'
import languageUrl from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url'

let ready, jobs = 0
// Job id → function told how far that image has been read, from 0 to 1.
const listeners = new Map()

function start() {
  // Tesseract requests <langPath>/eng.traineddata.gz, so vite.config.js keeps that name.
  const langPath = languageUrl.slice(0, languageUrl.lastIndexOf('/'))
  // createWorker never settles when setup fails; errorHandler is its only signal.
  return new Promise((resolve, reject) => {
    createWorker('eng', 1, { workerPath, corePath, langPath, workerBlobURL: false, cacheMethod: 'none', errorHandler: reject, logger: report })
      .then(resolve, reject)
  })
}

function report({ status, progress, userJobId }) {
  if (status === 'recognizing text') listeners.get(userJobId)?.(progress)
}

// Start the engine early so the first reading is quick.
export function prepare() {
  ready ||= start()
  ready.catch(() => { ready = undefined })
}

async function run(image, output, options = {}, onProgress) {
  const job = 'image-' + ++jobs
  if (onProgress) listeners.set(job, onProgress)
  ready ||= start()
  try {
    return (await (await ready).recognize(image, options, output, job)).data
  } catch (error) {
    ready = undefined
    throw error
  } finally { listeners.delete(job) }
}

export async function text(image, onProgress) {
  return (await run(image, { text: true }, {}, onProgress)).text.trim()
}

// Options given here apply to this image only, so page scans keep their own layout mode.
// The same ink can read differently at different sizes, so several are tried.
export const inkSizes = [[7, 64], [8, 100], [7, 32], [8, 48]]
export async function ink(image, { lines }, layout) {
  const { text, confidence } = await run(image, { text: true }, { tessedit_pageseg_mode: String(lines > 1 ? 6 : layout) })
  return { text: text.trim(), confidence }
}

export async function words(image, onProgress) {
  const { blocks } = await run(image, { blocks: true }, {}, onProgress)
  return (blocks || []).flatMap(b => b.paragraphs).flatMap(p => p.lines).flatMap(l => l.words)
}
