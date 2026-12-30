// Pads are measured in PDF units. The width follows the covered area, with room when that is very narrow.
export const padWidth = ({ width, height }) => Math.max(width, height * 2.5)
// Height of a pad in the list as a share of its width: the longer the text, the more room to write it.
export const padShape = text => Math.min(1.2, .4 + .02 * Math.max(0, [...text.trim()].length - 6))

function bounds(points) {
  const xs = points.map(p => p[0]), ys = points.map(p => p[1])
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) }
}
// Groups strokes into rows, in the order they were written. A new row starts when the pen
// returns to the left, below a row that already fills a good part of the pad.
export function inkRows(strokes, width) {
  const rows = []
  for (const stroke of strokes) {
    const box = bounds(stroke), middle = (box.top + box.bottom) / 2, row = rows.at(-1)
    const across = row && row.right - row.left
    if (!row || (middle > row.bottom - (row.bottom - row.top) * .1 && box.left < row.left + across * .35 && across > width * .4)) {
      rows.push({ ...box, strokes: [stroke] })
      continue
    }
    // Dots and crosses can be added to an earlier row afterwards.
    const home = middle < row.top && rows.find(other => middle >= other.top && middle <= other.bottom) || row
    home.strokes.push(stroke)
    Object.assign(home, { left: Math.min(home.left, box.left), right: Math.max(home.right, box.right), top: Math.min(home.top, box.top), bottom: Math.max(home.bottom, box.bottom) })
  }
  return rows
}
// Places the rows side by side, so that wrapped writing can be read as one line.
// `gap` is the space between them as a share of the height of a row.
export function joinRows(rows, gap) {
  const height = Math.max(...rows.map(row => row.bottom - row.top))
  const level = row => { const ys = row.strokes.flat().map(p => p[1]).sort((a, b) => a - b); return ys[ys.length >> 1] }
  let x = 0
  return rows.flatMap(row => {
    const across = x - row.left, down = -level(row)
    x += row.right - row.left + height * gap
    return row.strokes.map(stroke => stroke.map(([a, b]) => [a + across, b + down]))
  })
}
