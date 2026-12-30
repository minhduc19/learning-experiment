// The ways a page or handwriting can be read. To add one, list it here. Its module exports:
//   words(image, onProgress) → [{ text, confidence (0–100), bbox: { x0, y0, x1, y1 } }]
//   text(image, onProgress)  → the text in the picture
//   ink(image, { lines, words }, layout) → { text, confidence } for handwriting; words is the number expected
//                              on each line, and layout is from inkSizes
//   inkSizes                 → [layout, line height] pairs to try, best first
//   prepare(onProgress)      → starts loading what handwriting needs
// Pages and pictures are read with the first engine first; the others are offered after that.
// Handwriting starts with bestForInk, or the engine the learner last chose for it.
export const engines = [
  { id: 'basic', name: 'Basic', detail: 'Tesseract. Quick, best for clear print.', load: () => import('./basicOcr') },
  { id: 'pp-ocrv6', name: 'PP-OCRv6', detail: 'Better with handwriting and decorative text. Slower; downloads about 30 MB at first.', load: () => import('./ppOcr') },
  { id: 'doctr', name: 'docTR', detail: 'Reads word by word. English, French and similar. Slowest; downloads about 50 MB at first.', load: () => import('./doctr') },
]
export const basic = engines[0].id
export const bestForInk = 'pp-ocrv6'
export const engineName = id => engines.find(engine => engine.id === id)?.name

export const loadEngine = id => (engines.find(engine => engine.id === id) || engines[0]).load()
