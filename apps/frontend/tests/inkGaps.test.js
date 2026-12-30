import assert from 'node:assert/strict'
import { test } from 'node:test'
import { splitAtGaps } from '../src/utils/inkGaps.js'

const flags = text => [...text].map(letter => letter === '#')

test('splits at the widest gaps only', () => {
  assert.deepEqual(splitAtGaps(flags('..##.#....#.##..'), 2), [[2, 6], [10, 14]])
  assert.deepEqual(splitAtGaps(flags('..##.#....#.##..'), 1), [[2, 14]])
})
test('copes with too few gaps or no ink', () => {
  assert.deepEqual(splitAtGaps(flags('####'), 3), [[0, 4]])
  assert.deepEqual(splitAtGaps(flags('....'), 2), [])
})
