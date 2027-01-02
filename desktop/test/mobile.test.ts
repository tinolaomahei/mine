import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

// What a phone page and a reaction may be: what an agent writes is checked here before a phone sees it.

// the app's bundler finds './expr' without its ending; Node has to be told
registerHooks({ resolve: (s, c, next) => next(s.startsWith('./') && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) })
const { checkPage, checkReaction, needsApproval } = await import('../src/shared/mobile.ts')

const errors = (page: unknown) => checkPage(page).errors
const text = (t: string, more = {}) => ({ title: 'T', ...more, body: { type: 'text', text: t } })

test('a page reads only what it has', () => {
  assert.deepEqual(errors(text('{{ count(data.todos) }} {{ state.n }}', { data: ['todos'], state: { n: 1 } })), [])
  assert.match(errors(text('{{ data.todos }}'))[0], /data\.todos/)
  assert.match(errors(text('{{ state.n }}'))[0], /state\.n/)
})

test('any part can move, follow the clock and answer a touch', () => {
  const box = { type: 'column', lit: '#ffffff', press: [{ do: 'buzz', strength: 'light' }, { do: 'set', key: 'at', value: '{{ clock }}' }], scaleY: '{{ max(0, 1 - (clock - state.at)) }}', children: [] }
  const page = (body: object) => ({ title: 'T', full: true, state: { at: 0 }, body })
  assert.deepEqual(errors(page({ type: 'list', from: 12, across: true, item: box })), [])
  assert.match(errors(page({ ...box, press: [{ do: 'buzz', strength: 'huge' }] }))[0], /light, medium, strong/)
  assert.match(errors({ ...page(box), full: 'yes' })[0], /full/)
})

test('an event’s own data isn’t the page’s', () => {
  const on = { 'lights.done': [{ do: 'set', key: 'said', value: "{{ event.data.ok ? 'Done' : event.data.error }}" }] }
  assert.deepEqual(errors(text('{{ state.said }}', { state: { said: '' }, on })), [])
  assert.deepEqual(errors({ title: 'T', data: ['todos'], body: { type: 'list', from: 'todos', item: { type: 'text', text: '{{ item.data.x }} {{ item.state.y }}' } } }), [])
})

test('what isn’t a page is said plainly, and never throws', () => {
  for (const bad of [null, [], 'x', {}, { title: 'T' }, { title: 'T', body: { type: 'marquee' } }, { title: 'T', body: { type: 'button' } }, text('{{ 1 + }}')]) assert.ok(errors(bad).length, JSON.stringify(bad))
})

test('reactions that reach out need the person’s OK, and ones that stay home don’t', () => {
  const r = (step: object) => ({ id: 'r', title: 'R', on: 'a.b', do: [step] })
  const home = r({ do: 'emit', event: 'c.d' })
  const out = r({ do: 'run', command: 'x' })
  assert.deepEqual(checkReaction(home), [])
  assert.deepEqual(checkReaction(out), [])
  assert.equal(needsApproval(home as never), false)
  assert.equal(needsApproval(out as never), true)
})
