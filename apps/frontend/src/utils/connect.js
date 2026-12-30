// Connected selections: several boxes on one page that are hidden, answered and checked as one.
// Such a mark has `parts`, one for each box in reading order: { order, points, text, image, engine }.
// Its own `points` are where the answer is written: the first stretch of the phrase.

// Chinese and Japanese, with marks such as ー and 々.
const cjk = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]/u

const boxOf = ([[x, y], [a, b]]) => ({ left: Math.min(x, a), right: Math.max(x, a), top: Math.min(y, b), bottom: Math.max(y, b) })
const cornersOf = ({ left, right, top, bottom }) => [[left, top], [right, bottom]]
const union = (a, b) => ({ left: Math.min(a.left, b.left), right: Math.max(a.right, b.right), top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) })
const overlap = (a, b, from, to) => (Math.min(a[to], b[to]) - Math.max(a[from], b[from])) / Math.min(a[to] - a[from], b[to] - b[from])
const sameLine = (a, b) => overlap(a, b, 'top', 'bottom') > .5
const sameColumn = (a, b) => cjk.test(a.text) && cjk.test(b.text) && overlap(a, b, 'left', 'right') > .5

export const partsOf = mark => mark.parts || [{ order: mark.order, points: mark.points, text: mark.capture.text, image: mark.capture.image, engine: mark.capture.engine }]

// Words found on the page know their order. Drawn rectangles are read line by line.
function inReadingOrder(parts) {
  if (parts.every(part => Number.isInteger(part.order))) return [...parts].sort((a, b) => a.order - b.order)
  const lines = []
  for (const part of [...parts].sort((a, b) => { const [p, q] = [a, b].map(({ points }) => boxOf(points)); return p.top + p.bottom - q.top - q.bottom })) {
    const line = lines.find(([first]) => sameLine(boxOf(first.points), boxOf(part.points)))
    if (line) line.push(part)
    else lines.push([part])
  }
  return lines.flatMap(line => line.sort((a, b) => boxOf(a.points).left - boxOf(b.points).left))
}

// The boxes that cover a mark. Neighbours on one line share a box, unless another word is between them.
export function stretches(mark) {
  if (!mark.parts) return [mark.points]
  const found = []
  let last
  for (const part of mark.parts) {
    const box = { ...boxOf(part.points), text: part.text }, height = last && Math.max(last.bottom - last.top, box.bottom - box.top), width = last && Math.max(last.right - last.left, box.right - box.left)
    const known = Number.isInteger(part.order), next = last && (!known || part.order === last.order + 1), reach = known ? 1.5 : .6
    const beside = last && sameLine(last, box) && Math.max(last.left, box.left) - Math.min(last.right, box.right) < height * reach
    const below = last && sameColumn(last, box) && Math.max(last.top, box.top) - Math.min(last.bottom, box.bottom) < width * reach
    if (next && (beside || below)) found.push(union(found.pop(), box))
    else found.push(box)
    last = { ...box, order: part.order }
  }
  return found.map(cornersOf)
}

// English needs a space between words; Chinese and Japanese do not.
function join(before, after, newLine) {
  if (!before || !after) return before || after
  if (newLine && /\p{L}[-\u00ad‐]$/u.test(before) && /^\p{Ll}/u.test(after)) return before.slice(0, -1) + after
  return before + (cjk.test([...before].at(-1)) || cjk.test([...after][0]) ? '' : ' ') + after
}
const joinParts = parts => parts.reduce((text, part, i) => join(text, part.text.trim(), i && !sameLine(boxOf(parts[i - 1].points), boxOf(part.points))), '')

function build(mark, parts, text) {
  const { page, colour } = mark, blank = { page, mode: 'Rectangle', colour, answer: '', ink: [] }
  const [{ order, points, image = '', engine }] = parts
  if (parts.length === 1) return { ...blank, order, points, capture: { image, text, engine, status: '', copied: false } }
  const made = { ...blank, order, points, parts, capture: { image: '', text, status: '', copied: false } }
  return { ...made, points: stretches(made)[0] }
}

// One mark from two. Corrections the reader made to either text are kept when one simply follows the other.
export function connect(a, b) {
  const first = partsOf(a), second = partsOf(b), parts = inReadingOrder([...first, ...second])
  const starts = some => some.every((part, i) => parts[i] === part)
  const [before, after] = starts(first) ? [a, b] : starts(second) ? [b, a] : []
  const newLine = before && !sameLine(boxOf(partsOf(before).at(-1).points), boxOf(partsOf(after)[0].points))
  return build(a, parts, before ? join(before.capture.text.trim(), after.capture.text.trim(), newLine) : joinParts(parts))
}
export const separate = mark => mark.parts.map(part => build(mark, [part], part.text))
export function without(mark, order) {
  const parts = mark.parts.filter(part => part.order !== order)
  return build(mark, parts, joinParts(parts))
}

// The other mark on the page that is closest, which is most likely the rest of the phrase.
export function closest(mark, others) {
  const gap = (a, b) => Math.hypot(Math.max(0, a.left - b.right, b.left - a.right), Math.max(0, a.top - b.bottom, b.top - a.bottom))
  const distance = other => Math.min(...partsOf(mark).flatMap(p => partsOf(other).map(q => gap(boxOf(p.points), boxOf(q.points)))))
  return others.filter(other => other !== mark && other.page === mark.page)
    .reduce((best, other) => { const far = distance(other); return !best || far < best.far ? { other, far } : best }, null)?.other
}
