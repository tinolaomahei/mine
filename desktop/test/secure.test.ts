import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answer, approach, Frames, newKey } from '../src/main/mobile/secure.ts'

// The lock on the link to a phone: both sides agree, and anyone in between is found out.

const me = { key: newKey(), id: 'pc', name: 'desk', version: 1 }
const meet = (key = newKey()) => {
  const phone = approach(key)
  const desk = answer(phone.first, me)
  const p = phone.finish(desk.reply)
  return { p, d: desk.finish(p.third), key }
}

test('both sides get the same code and can read each other', () => {
  const { p, d, key } = meet()
  assert.match(p.code, /^\d{6}$/)
  assert.equal(p.code, d.code)
  assert.equal(d.theirs, key.public)
  assert.equal(p.theirs, me.key.public)
  for (const words of ['kia ora', '', 'x'.repeat(100_000)]) {
    assert.equal(d.link.open(p.link.seal(words)).toString(), words)
    assert.equal(p.link.open(d.link.seal(words)).toString(), words)
  }
})

test('a changed, repeated or swapped message is refused', () => {
  const a = meet()
  const sealed = a.p.link.seal('pay 1')
  sealed[0] ^= 1
  assert.throws(() => a.d.link.open(sealed))

  const b = meet()
  const once = b.p.link.seal('tap')
  b.d.link.open(once)
  assert.throws(() => b.d.link.open(once))

  const c = meet()
  c.p.link.seal('first')
  assert.throws(() => c.d.link.open(c.p.link.seal('second')))
})

test('a phone can’t change its keys after seeing the computer’s', () => {
  const phone = approach(newKey())
  const desk = answer(phone.first, me)
  const third = JSON.parse(phone.finish(desk.reply).third.toString())
  assert.throws(() => desk.finish(Buffer.from(JSON.stringify({ ...third, key: newKey().public }))), /changed its mind/)
})

test('someone in the middle shows two different codes', () => {
  const phone = approach(newKey())
  const middle = { ...me, key: newKey() }
  const toPhone = answer(phone.first, middle)
  const p = phone.finish(toPhone.reply)
  const toDesk = approach(middle.key)
  const desk = answer(toDesk.first, me)
  const d = desk.finish(toDesk.finish(desk.reply).third)
  assert.notEqual(p.code, d.code)
})

test('claiming a known phone’s key without having it gets nowhere', () => {
  const known = newKey()
  // the public half is known, the secret isn't
  const phone = approach({ secret: newKey().secret, public: known.public })
  const desk = answer(phone.first, me)
  const p = phone.finish(desk.reply)
  const d = desk.finish(p.third)
  assert.equal(d.theirs, known.public)
  assert.throws(() => d.link.open(p.link.seal('hello')))
})

test('nonsense is refused', () => {
  assert.throws(() => answer(Buffer.from('GET / HTTP/1.1'), me))
  assert.throws(() => answer(Buffer.from('{"v":2}'), me))
  assert.throws(() => answer(Buffer.from('{"v":1,"commit":"AAAA"}'), me))
})

test('frames come out whole however they arrive', () => {
  const all = Buffer.concat(['one', '', 'three'].map((s) => Frames.wrap(Buffer.from(s))))
  for (const size of [1, 3, 5, all.length]) {
    const f = new Frames(100)
    const got: string[] = []
    for (let i = 0; i < all.length; i += size) for (const b of f.push(all.subarray(i, i + size))) got.push(b.toString())
    assert.deepEqual(got, ['one', '', 'three'])
  }
  assert.throws(() => [...new Frames(4).push(Frames.wrap(Buffer.from('too long')))], /Too big/)
})
