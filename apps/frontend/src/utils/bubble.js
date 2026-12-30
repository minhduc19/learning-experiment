// Room for the result, the buttons and the edges around the pad, and the distance the tail covers.
const FRAME = 124, TAIL = 14, EDGE = 8
// `shape` is the height of the pad as a share of its width.
export function bubbleSize(shape, room) {
  const width = Math.round(Math.max(240, Math.min(420, 400 / shape, room - EDGE * 2)))
  return { width, height: Math.round(width * shape) + FRAME + TAIL }
}
// Above keeps the words that come next in reach, so it is used unless only below has room.
export function fitsAbove(area, size, view) {
  const above = area.y - view.top, below = view.top + view.height - area.y - area.height
  return above >= size.height || (below < size.height && above > below)
}
// Where the bubble goes, in the same units as `area`. `tail` is measured from its left edge.
export function placeBubble(area, size, above, across) {
  // Nothing can be scrolled into view above the first page.
  const up = above && area.y >= size.height
  const middle = area.x + area.width / 2
  const left = Math.max(EDGE, Math.min(across - size.width - EDGE, middle - size.width / 2))
  return {
    above: up, left, top: up ? area.y - TAIL : area.y + area.height + TAIL,
    tail: Math.max(24, Math.min(size.width - 24, middle - left)),
  }
}
