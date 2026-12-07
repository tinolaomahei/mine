import { describe, expect, it, vi } from 'vitest'
import { FRAME_JS, makeAnswer, makeMine, READ_ONLY, VIEW_JS, type Asker } from '../src/bridge'

const DOCS = {
  docs: {
    a: { id: 'a', text: 'Book the dentist', done: false, tags: ['home'], pic: '/_files/todos/pic.png', nested: { src: '/_files/todos/b.png', other: '/elsewhere' } },
    b: { id: 'b', text: 'Water the plants', done: true, tags: ['home'] },
    c: { id: 'c', text: 'Call Sam', done: false, tags: ['work'] },
  },
}

function widget(opened: string[] = []): Asker {
  return {
    data: ['todos'],
    base: '/w/abc/todos',
    load: async (c) => (c === 'todos' ? DOCS : null),
    open: (url) => {
      opened.push(url)
      return true
    },
  }
}

describe('the viewer’s answers', () => {
  const answer = makeAnswer()

  it('lists and gets from the frozen collection, with where filtering as mine does it', async () => {
    const w = widget()
    expect(((await answer(w, 'data.list', ['todos'])) as unknown[]).length).toBe(3)
    expect(((await answer(w, 'data.list', ['todos', { done: false }])) as { id: string }[]).map((d) => d.id)).toEqual(['a', 'c'])
    expect(((await answer(w, 'data.list', ['todos', { tags: ['home'] }])) as { id: string }[]).map((d) => d.id)).toEqual(['a', 'b'])
    expect(((await answer(w, 'data.list', ['todos', { done: 'false' }])) as unknown[]).length).toBe(0)
    expect(((await answer(w, 'data.list', ['todos', { missing: undefined }])) as unknown[]).length).toBe(3)
    expect(((await answer(w, 'data.get', ['todos', 'b'])) as { text: string }).text).toBe('Water the plants')
    expect(await answer(w, 'data.get', ['todos', 'zzz'])).toBeNull()
  })

  it('accepts a collection as a list of documents too', async () => {
    const w = { ...widget(), load: async () => Object.values(DOCS.docs) }
    expect(((await answer(w, 'data.list', ['todos', { id: 'c' }])) as unknown[]).length).toBe(1)
  })

  it('points /_files/ at the widget’s own frame, and leaves other strings alone', async () => {
    const a = (await answer(widget(), 'data.get', ['todos', 'a'])) as { pic: string; nested: { src: string; other: string } }
    expect(a.pic).toBe('/w/abc/todos/_files/todos/pic.png')
    expect(a.nested.src).toBe('/w/abc/todos/_files/todos/b.png')
    expect(a.nested.other).toBe('/elsewhere')
  })

  it('reads only the collections the widget declared', async () => {
    await expect(answer(widget(), 'data.list', ['secrets'])).rejects.toThrow('This widget can’t read “secrets”.')
    await expect(answer(widget(), 'data.get', ['secrets', 'a'])).rejects.toThrow(/can’t read/)
  })

  it('every write, run and ask fails with the read-only message', async () => {
    for (const [method, args] of [
      ['data.put', ['todos', { text: 'x' }]],
      ['data.patch', ['todos', 'a', { done: true }]],
      ['data.remove', ['todos', 'a']],
      ['data.file', ['todos', 'data:,x']],
      ['run', ['new-conversation', {}]],
      ['ask', ['do something']],
    ] as const) {
      await expect(answer(widget(), method, [...args])).rejects.toThrow(READ_ONLY)
    }
    expect(DOCS.docs.a.done).toBe(false)
  })

  it('opens only https links, and asks for nothing else', async () => {
    const opened: string[] = []
    const w = widget(opened)
    expect(await answer(w, 'open', ['https://example.com/issue/1'])).toBe(true)
    expect(await answer(w, 'open', ['javascript:alert(1)'])).toBe(false)
    expect(await answer(w, 'open', ['http://example.com'])).toBe(false)
    expect(opened).toEqual(['https://example.com/issue/1'])
    await expect(answer(w, 'camera.open', [])).rejects.toThrow(/isn’t something a shared copy can do/)
    await expect(answer(w, 'folders.list', [0, ''])).rejects.toThrow(/isn’t something a shared copy can do/)
  })
})

describe('window.mine in a shared widget', () => {
  it('reads through the viewer, refuses changes itself, and says where it is', async () => {
    const call = vi.fn(async () => [])
    const mine = makeMine(call, { instance: 'i1' })
    expect(mine.place).toBe('share')
    expect(mine.props).toEqual({ instance: 'i1' })
    expect(mine.preview).toBe(false)
    expect('camera' in mine).toBe(false)
    expect('microphone' in mine).toBe(false)
    await mine.data.list('todos', { done: false })
    await mine.data.get('todos', 'a')
    await mine.open('https://example.com')
    expect(call.mock.calls).toEqual([
      ['data.list', 'todos', { done: false }],
      ['data.get', 'todos', 'a'],
      ['open', 'https://example.com'],
    ])
    for (const p of [mine.data.put(), mine.data.patch(), mine.data.remove(), mine.data.file(), mine.run(), mine.ask()]) await expect(p).rejects.toThrow(READ_ONLY)
    expect(call).toHaveBeenCalledTimes(3)
  })

  it('runs a watcher once, and never again', async () => {
    vi.useFakeTimers()
    const mine = makeMine(async () => [], {})
    const fn = vi.fn()
    mine.data.watch('todos', fn)
    expect(fn).not.toHaveBeenCalled()
    vi.runAllTimers()
    vi.runAllTimers()
    expect(fn).toHaveBeenCalledTimes(1)
    const stopped = vi.fn()
    mine.data.watch('todos', stopped)()
    vi.runAllTimers()
    expect(stopped).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('the scripts sent to browsers are self-contained', () => {
    for (const js of [FRAME_JS, VIEW_JS]) {
      expect(js).not.toMatch(/__name|__vite|import\s|require\(/)
      expect(js).toContain('This is a shared copy, so it can’t change.')
    }
  })
})
