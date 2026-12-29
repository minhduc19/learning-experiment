import { PDFDocument, PDFInvalidObject } from '@cantoo/pdf-lib'

const MARK = '/Encrypt', latin = new TextDecoder('latin1')
// Decrypted files saved by an earlier version still contain an old /Encrypt entry,
// which makes them look locked. Rename it, keeping every byte position the same.
function withoutOldMark(bytes) {
  const copy = bytes.slice(), text = latin.decode(bytes)
  for (let at = text.indexOf(MARK); at >= 0; at = text.indexOf(MARK, at + 1)) copy[at + MARK.length - 1] = 120
  return copy
}
// Many PDFs open without a password but are still encrypted; the empty password unlocks them.
async function original(bytes, pdf) {
  let document
  try { document = await PDFDocument.load(bytes, { password: '' }) }
  catch (problem) {
    const { info } = await pdf.getMetadata()
    if (info.EncryptFilterName) throw problem
    document = await PDFDocument.load(withoutOldMark(bytes), { password: '' })
  }
  // The library keeps old cross-reference tables; saved again, their /Encrypt entry would lock the copy.
  for (const [ref, object] of document.context.enumerateIndirectObjects()) {
    if (object instanceof PDFInvalidObject && latin.decode(object.data).includes(MARK)) document.context.delete(ref)
  }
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
export async function insertPdfs(bytes, pdf, sources, after) {
  let pictures = false
  const edited = await editPdf(bytes, pdf, async document => {
    let position = after
    for (const source of sources) {
      const { result, asPictures } = await attempt(source.bytes, source.pdf, from => document.copyPages(from, from.getPageIndices()))
      pictures ||= asPictures
      for (const page of result) document.insertPage(position++, page)
    }
  })
  return { bytes: edited.bytes, asPictures: edited.asPictures || pictures }
}
