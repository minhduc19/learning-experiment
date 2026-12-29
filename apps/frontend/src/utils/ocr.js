// The ways a page or handwriting can be read. To add one, list it here. Its module exports:
//   words(image, onProgress) → [{ text, confidence (0–100), bbox: { x0, y0, x1, y1 } }]
//   text(image, onProgress)  → the text in the picture
//   ink(image, lines, layout) → { text, confidence } for handwriting of so many lines; layout is from inkSizes
//   inkSizes                 → [layout, line height] pairs to try, best first
//   prepare(onProgress)      → starts loading what handwriting needs
// The first engine is used for the first reading; the others are offered after that.
export const engines = [
  { id: 'basic', name: 'Basic', detail: 'Tesseract. Quick, best for clear print.', load: () => import('./basicOcr') },
  { id: 'pp-ocrv6', name: 'PP-OCRv6', detail: 'Better with handwriting and decorative text. Slower; downloads about 30 MB at first.', load: () => import('./ppOcr') },
]
export const basic = engines[0].id
export const engineName = id => engines.find(engine => engine.id === id)?.name

export const loadEngine = id => (engines.find(engine => engine.id === id) || engines[0]).load()
