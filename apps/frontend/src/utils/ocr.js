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

export async function recognise(image) {
  ready ||= start()
  try {
    const { data } = await (await ready).recognize(image)
    return data.text.trim()
  } catch (error) {
    ready = undefined
    throw error
  }
}
