import assert from 'node:assert/strict'
import test from 'node:test'
import { matches } from '../src/utils/answers.js'

test('ignores capitals, spacing, line breaks, quote styles and final punctuation', () => {
  assert.ok(matches('  payment WITHIN\nthirty   days ', 'Payment within thirty days.'))
  assert.ok(matches("it's 9-5", 'It’s 9–5'))
  assert.ok(matches('eventually', '(eventually)'))
  assert.ok(matches('quoted', '“quoted”,'))
  assert.ok(matches('今天天气', '今天\n天气。'))
})

test('rejects wrong, partial and empty answers', () => {
  assert.ok(!matches('Payment within thirty', 'Payment within thirty days'))
  assert.ok(!matches('1,250.57', '1,250.75'))
  assert.ok(!matches('5', '-5'))
  assert.ok(!matches('5', '$5'))
  assert.ok(!matches('resume', 'résumé'))
  assert.ok(!matches('', ''))
  assert.ok(!matches('...', '?'))
})
