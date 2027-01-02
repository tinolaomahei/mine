import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PARCEL_MAX, Parcels } from '../src/main/mobile/parcels.ts'

// Files from a phone: whole or not at all, and once.

const whole = Buffer.from('a picture, in pieces')
const piece = (at: number, to: number, more = {}) => ({ id: 'p', name: 'shot.png', size: whole.length, at, bytes: whole.subarray(at, to).toString('base64'), ...more })

test('pieces make the file again, and it arrives once', () => {
  const p = new Parcels()
  assert.deepEqual(p.take('phone', piece(0, 8)), { id: 'p', have: 8 })
  const r = p.take('phone', piece(8, whole.length))
  assert.equal(r.done, true)
  assert.equal(r.file?.name, 'shot.png')
  assert.deepEqual(r.file?.bytes, whole)
  assert.deepEqual(p.take('phone', piece(0, 8)), { id: 'p', have: whole.length, done: true })
})

test('a dropped line starts it again', () => {
  const p = new Parcels()
  p.take('phone', piece(0, 8))
  p.drop('phone')
  assert.match(p.take('phone', piece(8, 12)).error!, /missing/)
  p.take('phone', piece(0, 5))
  assert.deepEqual(p.take('phone', piece(5, whole.length)).file?.bytes, whole)
})

test('an empty file arrives', () => {
  assert.equal(new Parcels().take('phone', { id: 'e', name: 'e.txt', size: 0, at: 0, bytes: '' }).file?.bytes.length, 0)
})

test('what doesn’t add up is refused', () => {
  const bad = [{}, piece(0, 8, { size: PARCEL_MAX + 1 }), piece(0, 8, { size: 3 }), piece(0, 8, { size: -1 }), piece(0, 8, { size: 'x' }), piece(4, 8), piece(0, 0)]
  for (const m of bad) assert.ok(new Parcels().take('phone', m).error, JSON.stringify(m))
  const p = new Parcels()
  p.take('phone', piece(0, 8))
  assert.ok(p.take('another', piece(8, 12)).error, 'one phone can’t finish another’s')
})
