// Room for the result, the buttons and the edges around the pad, and the distance the tail covers.
const FRAME = 124, TAIL = 14, EDGE = 8
// Longest tail, half its width, and the closest it comes to a corner.
const REACH = 48, HALF = 9, CORNER = 32
const between = (low, value, high) => Math.max(low, Math.min(high, value))

// `shape` is the height of the pad as a share of its width.
export function bubbleSize(shape, room) {
  const width = Math.round(Math.max(240, Math.min(420, 400 / shape, room - EDGE * 2)))
  return { width, height: Math.round(width * shape) + FRAME }
}
// Above keeps the words that come next in reach, so it is used unless only below has room.
export function fitsAbove(area, size, view) {
  const above = area.y - view.top, below = view.top + view.height - area.y - area.height, need = size.height + TAIL
  return above >= need || (below < need && above > below)
}
// Where the bubble goes by itself, in the same units as `area`.
export function placeBubble(area, size, above, across) {
  // Nothing can be scrolled into view above the first page.
  const up = above && area.y >= size.height + TAIL
  return {
    x: between(EDGE, area.x + area.width / 2 - size.width / 2, Math.max(EDGE, across - size.width - EDGE)),
    y: up ? area.y - TAIL - size.height : area.y + area.height + TAIL,
  }
}
// Keeps a dragged bubble inside the part of the page on screen.
export function keepInView({ x, y }, size, view) {
  return {
    x: between(view.left + EDGE, x, Math.max(view.left + EDGE, view.left + view.width - size.width - EDGE)),
    y: between(view.top + EDGE, y, Math.max(view.top + EDGE, view.top + view.height - size.height - EDGE)),
  }
}
// The three corners of the tail, from the side of the bubble nearest the selection.
// It stays short, so a bubble dragged far away does not cover the page with it. None when they overlap.
export function bubbleTail(area, bubble) {
  const right = bubble.x + bubble.width, bottom = bubble.y + bubble.height
  const gaps = { down: area.y - bottom, up: bubble.y - area.y - area.height, right: area.x - right, left: bubble.x - area.x - area.width }
  const side = Object.keys(gaps).reduce((a, b) => gaps[b] > gaps[a] ? b : a)
  if (gaps[side] <= 2) return null
  const middle = [area.x + area.width / 2, area.y + area.height / 2]
  let base, aim, along
  if (side === 'down' || side === 'up') {
    base = [between(bubble.x + CORNER, middle[0], right - CORNER), side === 'down' ? bottom : bubble.y]
    aim = [middle[0], side === 'down' ? area.y : area.y + area.height]
    along = [HALF, 0]
  } else {
    base = [side === 'right' ? right : bubble.x, between(bubble.y + CORNER, middle[1], bottom - CORNER)]
    aim = [side === 'right' ? area.x : area.x + area.width, middle[1]]
    along = [0, HALF]
  }
  const away = [aim[0] - base[0], aim[1] - base[1]], length = Math.hypot(...away), reach = Math.min(REACH, length - 2) / length
  return [
    [base[0] - along[0], base[1] - along[1]],
    [base[0] + away[0] * reach, base[1] + away[1] * reach],
    [base[0] + along[0], base[1] + along[1]],
  ]
}
