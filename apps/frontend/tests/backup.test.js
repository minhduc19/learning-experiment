import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeBackup, readBackup } from '../src/utils/backup.js'

const mark = { page: 1, mode: 'Rectangle', colour: '#f00', points: [[1, 2], [3, 4]], answer: 'été', ink: [[[1, 1], [2, 2]]], capture: { image: '', text: '学', status: '' } }
const details = (id, name) => ({ id, name, tool: 'words', added: 1, openedAt: 2, page: 3, marks: [mark], found: { 1: { items: [], status: 'x' } } })

test('a backup comes back the same, also with equal or unusual names', async () => {
  const names = ['a.pdf', 'A.pdf', 'Bài/tập: 1.pdf']
  const blob = makeBackup(names.map((name, i) => ({ details: details('id' + i, name), bytes: new Uint8Array([i, 2, 3]) })))
  const back = await readBackup(blob)
  assert.deepEqual(back.map(entry => entry.details), names.map((name, i) => details('id' + i, name)))
  assert.deepEqual(await Promise.all(back.map(async entry => [...await entry.bytes()])), [[0, 2, 3], [1, 2, 3], [2, 2, 3]])
})
test('damaged and unrelated files are refused', async () => {
  await assert.rejects(readBackup(new Blob(['hello'])), /not a ZIP/)
  const blob = makeBackup([{ details: details('a', 'a.pdf'), bytes: new Uint8Array(100).fill(7) }]), bytes = new Uint8Array(await blob.arrayBuffer())
  bytes[bytes.indexOf(7, bytes.length / 2 | 0) > 0 ? bytes.lastIndexOf(7) : 0] = 8
  const [entry] = await readBackup(new Blob([bytes]))
  await assert.rejects(entry.bytes(), /damaged/)
})
test('unusable marks are left out', async () => {
  const bad = { ...details('a', 'a.pdf'), marks: [mark, { page: 1 }, null, { ...mark, points: [['x', 1]] }] }
  const [entry] = await readBackup(makeBackup([{ details: bad, bytes: new Uint8Array([1]) }]))
  assert.equal(entry.details.marks.length, 1)
})
