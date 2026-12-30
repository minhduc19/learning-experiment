// The page's side of an OCR worker.
export function ocrClient(name, createWorker) {
  const waiting = new Map(), loaded = new Set()
  let worker, jobs = 0

  function start() {
    worker = createWorker()
    worker.onmessage = ({ data: { id, progress, result, problem } }) => {
      const job = waiting.get(id)
      if (progress !== undefined) return job.onProgress?.(progress)
      waiting.delete(id)
      if (problem) job.reject(new Error(problem))
      else job.resolve(result)
    }
    worker.onerror = event => {
      event.preventDefault?.()
      for (const job of waiting.values()) job.reject(new Error(event.message || `${name} stopped`))
      waiting.clear()
      loaded.clear()
      worker.terminate()
      worker = undefined
    }
  }
  function ask(task, details = {}, onProgress) {
    if (!worker) start()
    return new Promise((resolve, reject) => {
      const id = ++jobs
      waiting.set(id, { resolve, reject, onProgress })
      worker.postMessage({ id, task, ...details })
    })
  }
  async function load(names, onProgress) {
    if (names.every(model => loaded.has(model))) return
    await ask('load', { names }, onProgress && (part => onProgress(part, `Loading ${name}`)))
    names.forEach(model => loaded.add(model))
  }
  return { ask, load }
}

// Draw something and get its pixels in a form that can be sent to a worker.
export function picture(width, height, draw) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  context.imageSmoothingQuality = 'high'
  draw(context)
  return { data: context.getImageData(0, 0, width, height).data, width, height }
}

// Draw the part of an image inside a rotated box, straightened, at the given place and size.
export function drawBox(context, image, box, x, y, width, height) {
  context.translate(x, y)
  context.scale(width / box.width, height / box.height)
  context.translate(box.width / 2, box.height / 2)
  context.rotate(-box.angle)
  context.drawImage(image, -box.x, -box.y)
}
export const wholeImage = image => ({ x: image.width / 2, y: image.height / 2, width: image.width, height: image.height, angle: 0 })
