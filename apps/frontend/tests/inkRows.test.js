import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inkRows, joinRows, padShape } from '../src/utils/inkRows.js'

const letter = (x, y) => [[x, y], [x + 8, y + 10]]
const row = (y, count) => Array.from({ length: count }, (_, i) => letter(i * 10, y))

test('longer text gets a taller pad, up to a limit', () => {
  const shapes = ['Valve', 'cardiovascular', 'the cardiovascular system'].map(padShape)
  assert.ok(shapes[0] < shapes[1] && shapes[1] < shapes[2])
  assert.equal(padShape('a'.repeat(500)), 1.2)
})
test('keeps one row together, with dots, crosses and tails', () => {
  const strokes = [...row(20, 7), [[12, 12], [13, 12]], [[5, 25], [15, 25]], [[60, 28], [64, 38]]]
  assert.equal(inkRows(strokes, 100).length, 1)
  // The bar of an F, then its stem.
  assert.equal(inkRows([[[5, 5], [15, 5]], [[5, 5], [5, 25]]], 100).length, 1)
})
test('finds wrapped rows and joins them in reading order', () => {
  // The last stroke is a dot added to the first row afterwards.
  const rows = inkRows([...row(10, 8), ...row(30, 5), [[33, 12], [34, 12]]], 100)
  assert.deepEqual(rows.map(r => r.strokes.length), [9, 5])
  const joined = joinRows(rows, .5)
  assert.ok(Math.min(...joined.slice(9).flat().map(p => p[0])) > Math.max(...joined.slice(0, 9).flat().map(p => p[0])))
})
