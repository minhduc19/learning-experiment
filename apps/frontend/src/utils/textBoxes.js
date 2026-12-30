// Turns the text detector's map (how likely each pixel is text, 0–1) into rotated boxes,
// following the steps PaddleOCR and docTR share. The defaults are PaddleOCR's.
const PIXEL = .3

// The smallest rotated rectangle around a set of points.
function smallestBox(points) {
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const half = list => {
    const hull = []
    for (const point of list) {
      while (hull.length > 1 && turn(hull.at(-2), hull.at(-1), point) <= 0) hull.pop()
      hull.push(point)
    }
    return hull.slice(0, -1)
  }
  const hull = [...half(points), ...half([...points].reverse())]
  let best = null
  hull.forEach(([x, y], i) => {
    const [nextX, nextY] = hull[(i + 1) % hull.length]
    // Any side will do, so keep the angle within 45° of level.
    let angle = Math.atan2(nextY - y, nextX - x)
    angle -= Math.round(angle / (Math.PI / 2)) * Math.PI / 2
    const cos = Math.cos(angle), sin = Math.sin(angle)
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
    for (const [px, py] of hull) {
      const across = px * cos + py * sin, down = py * cos - px * sin
      left = Math.min(left, across); right = Math.max(right, across)
      top = Math.min(top, down); bottom = Math.max(bottom, down)
    }
    const width = right - left, height = bottom - top
    if (best && best.width * best.height <= width * height) return
    const across = (left + right) / 2, down = (top + bottom) / 2
    best = { x: across * cos - down * sin, y: across * sin + down * cos, width, height, angle }
  })
  return best
}

function score(map, width, height, box) {
  const cos = Math.cos(box.angle), sin = Math.sin(box.angle)
  const reachX = (Math.abs(cos) * box.width + Math.abs(sin) * box.height) / 2, reachY = (Math.abs(sin) * box.width + Math.abs(cos) * box.height) / 2
  let sum = 0, count = 0
  for (let y = Math.max(0, Math.floor(box.y - reachY)); y <= Math.min(height - 1, box.y + reachY); y++) {
    for (let x = Math.max(0, Math.floor(box.x - reachX)); x <= Math.min(width - 1, box.x + reachX); x++) {
      const dx = x - box.x, dy = y - box.y
      if (Math.abs(dx * cos + dy * sin) > box.width / 2 + .5 || Math.abs(dy * cos - dx * sin) > box.height / 2 + .5) continue
      sum += map[y * width + x]
      count++
    }
  }
  return count ? sum / count : 0
}

// Boxes are { x, y, width, height, angle } around their centre, in reading order.
export function textBoxes(map, width, height, { grow: growth = 1.6, thicken = true, sure = .5, smallest = 3 } = {}) {
  const reach = thicken ? [[0, 0], [1, 0], [0, 1], [1, 1]] : [[0, 0]]
  const mask = new Uint8Array(width * height), boxes = []
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (map[y * width + x] <= PIXEL) continue
    // Thicken by one pixel, which joins letters that nearly touch.
    for (const [dx, dy] of reach) if (x + dx < width && y + dy < height) mask[(y + dy) * width + x + dx] = 1
  }
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] !== 1) continue
    const rows = new Map(), stack = [start]
    mask[start] = 2
    while (stack.length) {
      const at = stack.pop(), x = at % width, y = (at - x) / width, row = rows.get(y)
      if (!row) rows.set(y, [x, x])
      else { row[0] = Math.min(row[0], x); row[1] = Math.max(row[1], x) }
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
        const next = ny * width + nx
        if (mask[next] === 1) { mask[next] = 2; stack.push(next) }
      }
    }
    const box = smallestBox([...rows].flatMap(([y, [from, to]]) => from === to ? [[from, y]] : [[from, y], [to, y]]))
    if (!box || Math.min(box.width, box.height) < smallest || score(map, width, height, box) < sure) continue
    // The detector marks the core of each line, so grow the box to cover whole letters.
    const grow = 2 * growth * box.width * box.height / (2 * (box.width + box.height))
    boxes.push({ ...box, width: box.width + grow, height: box.height + grow })
  }
  return inReadingOrder(boxes)
}

function inReadingOrder(boxes) {
  const rows = []
  for (const box of boxes.sort((a, b) => a.y - b.y)) {
    const row = rows.at(-1)
    if (row && box.y - row[0].y < Math.min(box.height, row[0].height) / 2) row.push(box)
    else rows.push([box])
  }
  return rows.flatMap(row => row.sort((a, b) => a.x - b.x))
}
