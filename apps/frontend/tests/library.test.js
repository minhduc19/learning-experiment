import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fingerprint } from '../src/utils/library.js'

test('a fingerprint depends on the contents, their order and length', () => {
  const print = (...bytes) => fingerprint(new Uint8Array(bytes))
  assert.equal(print(1, 2, 3), print(1, 2, 3))
  assert.equal(new Set([print(1, 2, 3), print(3, 2, 1), print(1, 2), print(1, 2, 3, 0), print()]).size, 5)
})
