import { Util } from 'pdfjs-dist'

const measure = document.createElement('canvas').getContext('2d')
// Chinese and Japanese have no spaces, so test those characters one by one.
const tokens = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+|\s+/gu

// Render only the region, sharper than the on-screen page.
export async function screenshot(pdfPage, { x, y, width, height }) {
  const scale = Math.min(4, 4000 / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const viewport = pdfPage.getViewport({ scale, offsetX: -x * scale, offsetY: -y * scale })
  await pdfPage.render({ canvas, viewport }).promise
  return canvas
}

// Return the PDF's own text whose words are centred inside the region.
export async function embeddedText(pdfPage, { x, y, width, height }) {
  const viewport = pdfPage.getViewport({ scale: 1 })
  const content = await pdfPage.getTextContent()
  let text = ''
  for (const item of content.items) {
    if (item.str) {
      const [a, b, c, d, e, f] = Util.transform(viewport.transform, item.transform)
      const along = Math.hypot(a, b) || 1, up = Math.hypot(c, d) || 1
      const length = item.width * viewport.scale * viewport.userUnit, middle = item.height * viewport.userUnit * .35
      measure.font = `20px ${content.styles[item.fontName]?.fontFamily || 'sans-serif'}`
      const total = measure.measureText(item.str).width || 1
      for (const match of item.str.matchAll(tokens)) {
        if (!match[0].trim()) { text += ' '; continue }
        const before = measure.measureText(item.str.slice(0, match.index)).width
        const position = (before + measure.measureText(match[0]).width / 2) / total * length
        const px = e + a / along * position + c / up * middle
        const py = f + b / along * position + d / up * middle
        text += px >= x && px <= x + width && py >= y && py <= y + height ? match[0] : ' '
      }
    }
    if (item.hasEOL) text += '\n'
  }
  return text.split('\n').map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n')
}
