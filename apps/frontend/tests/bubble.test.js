import assert from 'node:assert/strict'
import test from 'node:test'
import { bubbleSize, bubbleTail, fitsAbove, keepInView, placeBubble } from '../src/utils/bubble.js'

const size = { width: 400, height: 236 }, view = { top: 1000, height: 800, left: 0, width: 1000 }
const word = { x: 460, y: 1400, width: 80, height: 20 }

test('sits above the selection when there is room, otherwise on the roomier side', () => {
  assert.equal(fitsAbove(word, size, view), true)
  assert.equal(fitsAbove({ ...word, y: 1050 }, size, view), false)
  assert.equal(fitsAbove({ ...word, y: 1200 }, size, { top: 1000, height: 300 }), true)
})

test('never goes above the first page', () => {
  assert.ok(placeBubble({ ...word, y: 100 }, size, true, 1000).y > 120)
})

test('stays inside the page area with its tail on the selection', () => {
  for (const x of [20, 460, 900]) {
    const area = { ...word, x }, place = placeBubble(area, size, true, 1000), [, tip] = bubbleTail(area, { ...place, ...size })
    assert.ok(place.x >= 8 && place.x + size.width <= 992)
    assert.ok(tip[0] >= x && tip[0] <= x + 80 && tip[1] <= area.y && tip[1] > area.y - 5)
  }
})

test('the tail leaves from the side facing the selection, stays short, and goes when they overlap', () => {
  const at = (x, y) => bubbleTail(word, { x, y, ...size })
  assert.equal(at(300, 1300), null)
  assert.ok(at(20, 1300)[1][0] > 420)
  assert.ok(at(580, 1300)[1][0] < 580)
  assert.ok(at(300, 1500)[1][1] < 1500)
  const [from, tip] = at(300, 1700)
  assert.ok(Math.hypot(tip[0] - from[0], tip[1] - from[1]) < 55)
})

test('a dragged bubble stays on screen', () => {
  assert.deepEqual(keepInView({ x: -500, y: 0 }, size, view), { x: 8, y: 1008 })
  assert.deepEqual(keepInView({ x: 5000, y: 5000 }, size, view), { x: 592, y: 1556 })
})

test('fits a narrow screen and stays short for long text', () => {
  assert.equal(bubbleSize(.4, 2000).width, 420)
  assert.equal(bubbleSize(.4, 390).width, 374)
  assert.ok(bubbleSize(1.2, 2000).height < 550)
})
