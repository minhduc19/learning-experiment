import assert from 'node:assert/strict'
import { test } from 'node:test'
import { textBoxes } from '../src/utils/textBoxes.js'

// Marks a line of text around a centre, turned by an angle.
function map(width, height, lines) {
  const values = new Float32Array(width * height)
  for (const [cx, cy, w, h, angle = 0] of lines) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const across = (x - cx) * Math.cos(angle) + (y - cy) * Math.sin(angle), down = (y - cy) * Math.cos(angle) - (x - cx) * Math.sin(angle)
    if (Math.abs(across) <= w / 2 && Math.abs(down) <= h / 2) values[y * width + x] = .9
  }
  return values
}

test('finds lines in reading order, with room around the letters', () => {
  const boxes = textBoxes(map(300, 120, [[220, 32, 80, 10], [60, 30, 80, 10], [100, 90, 150, 10]]), 300, 120)
  assert.deepEqual(boxes.map(box => Math.round(box.x / 10) * 10), [60, 220, 100])
  assert.ok(boxes.every(box => box.height > 20 && box.height < 30))
})
test('follows a tilted line and ignores specks', () => {
  const boxes = textBoxes(map(300, 200, [[150, 100, 160, 12, .3], [20, 20, 1, 1]]), 300, 200)
  assert.equal(boxes.length, 1)
  assert.ok(Math.abs(boxes[0].angle - .3) < .03)
})
