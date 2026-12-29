// Text recognition for scanned pages. Loaded on first use and served from this
// site, so page images never leave the browser.
import { createWorker } from 'tesseract.js'
import workerPath from 'tesseract.js/dist/worker.min.js?url'
import corePath from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url'
import languageUrl from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url'

let ready

function start() {
  // Tesseract requests <langPath>/eng.traineddata.gz, so vite.config.js keeps that name.
  const langPath = languageUrl.slice(0, languageUrl.lastIndexOf('/'))
  // createWorker never settles when setup fails; errorHandler is its only signal.
  return new Promise((resolve, reject) => {
    createWorker('eng', 1, { workerPath, corePath, langPath, workerBlobURL: false, cacheMethod: 'none', errorHandler: reject })
      .then(resolve, reject)
  })
}

async function run(image, output, options = {}) {
  ready ||= start()
  try {
    return (await (await ready).recognize(image, options, output)).data
  } catch (error) {
    ready = undefined
    throw error
  }
}

export async function recognise(image) {
  return (await run(image, { text: true })).text.trim()
}

// Options given here apply to this image only, so page scans keep their own layout mode.
export async function recogniseHandwriting(image, layout) {
  const { text, confidence } = await run(image, { text: true }, { tessedit_pageseg_mode: String(layout) })
  return { text: text.trim(), confidence }
}

export async function recogniseWords(image) {
  const { blocks } = await run(image, { blocks: true })
  return (blocks || []).flatMap(b => b.paragraphs).flatMap(p => p.lines).flatMap(l => l.words)
}
