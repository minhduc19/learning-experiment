import assert from 'node:assert/strict'
import test from 'node:test'
import { bubbleSize, fitsAbove, placeBubble } from '../src/utils/bubble.js'

const size = { width: 400, height: 250 }, view = { top: 1000, height: 800 }

test('sits above the selection when there is room, otherwise on the roomier side', () => {
  assert.equal(fitsAbove({ x: 0, y: 1400, width: 80, height: 20 }, size, view), true)
  assert.equal(fitsAbove({ x: 0, y: 1050, width: 80, height: 20 }, size, view), false)
  assert.equal(fitsAbove({ x: 0, y: 1200, width: 80, height: 20 }, size, { top: 1000, height: 300 }), true)
})

test('never goes above the first page', () => {
  const place = placeBubble({ x: 300, y: 100, width: 80, height: 20 }, size, true, 1000)
  assert.equal(place.above, false)
  assert.ok(place.top > 120)
})

test('stays inside the page area with its tail on the selection', () => {
  for (const x of [20, 460, 900]) {
    const { left, tail } = placeBubble({ x, y: 600, width: 80, height: 20 }, size, true, 1000)
    assert.ok(left >= 8 && left + size.width <= 992)
    assert.ok(left + tail >= x && left + tail <= x + 80)
  }
})

test('fits a narrow screen and stays short for long text', () => {
  assert.equal(bubbleSize(.4, 2000).width, 420)
  assert.equal(bubbleSize(.4, 390).width, 374)
  assert.ok(bubbleSize(1.2, 2000).height < 550)
})
