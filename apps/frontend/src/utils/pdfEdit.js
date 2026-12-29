import { PDFDocument } from '@cantoo/pdf-lib'

// Many PDFs open without a password but are still encrypted; the empty password unlocks them.
async function original(bytes, pdf) {
  const document = await PDFDocument.load(bytes, { password: '' })
  if (document.getPageCount() !== pdf.numPages) throw new Error('Some pages could not be read')
  return document
}
// For files that cannot be edited: the same pages as pictures.
async function pictures(bytes, pdf) {
  const document = await PDFDocument.create(), canvas = window.document.createElement('canvas')
  for (let number = 1; number <= pdf.numPages; number++) {
    const page = await pdf.getPage(number), { width, height } = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: Math.min(3, 2200 / Math.max(width, height)) })
    canvas.width = Math.ceil(viewport.width)
    canvas.height = Math.ceil(viewport.height)
    await page.render({ canvas, viewport }).promise
    document.addPage([width, height]).drawImage(await document.embedJpg(canvas.toDataURL('image/jpeg', .9)), { x: 0, y: 0, width, height })
  }
  canvas.width = canvas.height = 0
  return document
}
async function attempt(bytes, pdf, work) {
  try { return { result: await work(await original(bytes, pdf), false), asPictures: false } }
  catch (problem) {
    console.warn('Using pictures of the pages:', problem)
    return { result: await work(await pictures(bytes, pdf), true), asPictures: true }
  }
}

// `draw` is told whether the pages are pictures, which changes their coordinates.
export async function editPdf(bytes, pdf, draw) {
  const { result, asPictures } = await attempt(bytes, pdf, async (document, asPictures) => {
    await draw(document, asPictures)
    return document.save()
  })
  return { bytes: result, asPictures }
}
// Put all pages of `sources` ({ bytes, pdf }) after the given page; 0 is the start.
export function insertPdfs(bytes, pdf, sources, after) {
  return editPdf(bytes, pdf, async document => {
    let position = after
    for (const source of sources) {
      const { result } = await attempt(source.bytes, source.pdf, from => document.copyPages(from, from.getPageIndices()))
      for (const page of result) document.insertPage(position++, page)
    }
  })
}
