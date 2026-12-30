// Splits a row of flags (true where there is ink) at its widest blanks into at most `count` parts,
// given as [start, end] pairs.
export function splitAtGaps(ink, count) {
  const first = ink.indexOf(true), last = ink.lastIndexOf(true), gaps = []
  if (first < 0) return []
  for (let i = first, start = null; i <= last; i++) {
    if (!ink[i]) start ??= i
    else if (start !== null) { gaps.push([start, i]); start = null }
  }
  const cuts = gaps.sort((a, b) => b[1] - b[0] - a[1] + a[0]).slice(0, count - 1).sort((a, b) => a[0] - b[0])
  return [first, ...cuts.map(gap => gap[1])].map((from, i) => [from, cuts[i]?.[0] ?? last + 1])
}

// Boxes around each word of dark writing on white. `counts` is the number of words on each line.
export function inkWords({ data, width, height }, counts) {
  const dark = (x, y) => data[(y * width + x) * 4] < 128
  const rows = Array.from({ length: height }, (_, y) => { for (let x = 0; x < width; x++) if (dark(x, y)) return true; return false })
  return splitAtGaps(rows, counts.length).map(([top, bottom], line) => {
    const columns = Array.from({ length: width }, (_, x) => { for (let y = top; y < bottom; y++) if (dark(x, y)) return true; return false })
    return splitAtGaps(columns, counts[line]).map(([left, right]) => ({ x: (left + right) / 2, y: (top + bottom) / 2, width: right - left, height: bottom - top, angle: 0 }))
  })
}
