import assert from 'node:assert/strict'
import { test } from 'node:test'
import { matches } from '../src/utils/answers.js'
import { closest, connect, separate, stretches, without } from '../src/utils/connect.js'

const word = (text, x, y, order, width = 40, height = 10) => ({ page: 1, mode: 'Rectangle', order, colour: '#111111', answer: 'old', ink: [], points: [[x, y], [x + width, y + height]], capture: { image: '', text, status: '', copied: false } })

test('joins neighbours in reading order under one cover', () => {
  const phrase = connect(word('Valve', 45, 0, 1), word('Mitral', 0, 0, 0))
  assert.equal(phrase.capture.text, 'Mitral Valve')
  assert.deepEqual(stretches(phrase), [[[0, 0], [85, 10]]])
  assert.deepEqual([phrase.order, phrase.answer, phrase.points], [0, '', [[0, 0], [85, 10]]])
  assert.deepEqual(separate(phrase).map(mark => [mark.capture.text, mark.order, mark.parts]), [['Mitral', 0, undefined], ['Valve', 1, undefined]])
})
test('does not cover a word in between, or join separate lines', () => {
  assert.equal(stretches(connect(word('look', 0, 0, 0), word('up', 50, 0, 2))).length, 2)
  assert.equal(stretches(connect(word('Mitral', 200, 0, 5), word('Valve', 0, 14, 6))).length, 2)
})
test('Chinese and Japanese are joined without spaces, across and down', () => {
  assert.equal(connect(word('心', 0, 0, 0, 10), word('臓', 11, 0, 1, 10)).capture.text, '心臓')
  assert.equal(connect(word('コーヒー', 0, 0, 0), word('カップ', 41, 0, 1)).capture.text, 'コーヒーカップ')
  assert.equal(connect(word('T', 0, 0, 0, 8), word('細胞', 9, 0, 1, 20)).capture.text, 'T細胞')
  assert.ok(matches('T 細胞', 'T細胞'))
  assert.equal(stretches(connect(word('心', 0, 0, 0, 10), word('臓', 0, 11, 1, 10))).length, 1)
})
test('drops a hyphen only where a line was broken', () => {
  assert.equal(connect(word('cardio-', 200, 0, 0), word('vascular', 0, 14, 1)).capture.text, 'cardiovascular')
  assert.equal(connect(word('left-', 0, 0, 0), word('sided', 42, 0, 1)).capture.text, 'left- sided')
})
test('keeps corrections, and drawn rectangles are read line by line', () => {
  const phrase = connect(word('Mitra1', 0, 0, 0), word('Valve', 45, 0, 1))
  phrase.capture.text = 'Mitral Valve'
  assert.equal(connect(phrase, word('disease', 90, 0, 2)).capture.text, 'Mitral Valve disease')
  const drawn = [word('three', 0, 20), word('two', 60, 1), word('one', 0, 0)].reduce(connect)
  assert.equal(drawn.capture.text, 'one two three')
})
test('removing a word leaves the rest, down to a plain selection', () => {
  const three = [word('a', 0, 0, 0), word('b', 45, 0, 1), word('c', 90, 0, 2)].reduce(connect), two = without(three, 1)
  assert.deepEqual([two.capture.text, stretches(two).length], ['a c', 2])
  assert.deepEqual([without(two, 0).capture.text, without(two, 0).parts, without(two, 0).order], ['c', undefined, 2])
})
test('finds the closest selection on the same page', () => {
  const mark = word('Valve', 45, 0, 1), near = word('Mitral', 0, 0, 0), far = word('blood', 0, 90, 9), other = { ...word('x', 46, 0, 1), page: 2 }
  assert.equal(closest(mark, [mark, other, far, near]), near)
  assert.equal(closest(mark, [mark, other]), undefined)
})
