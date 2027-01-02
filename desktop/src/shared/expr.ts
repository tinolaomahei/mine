// The small language phone pages and reactions use to put values in text:
// "{{ count(where(data.todos, 'done', false)) }} left". It reads values and
// works things out; it can't loop, assign or call anything but the functions
// below, so a page stays data, never code.
//
// The Android app has the same language in Kotlin (android/.../Expr.kt).
// spec/mobile-expressions.json holds cases both must agree on: change one side,
// change the other and add a case. This file imports nothing, so a plain Node
// script can run it.

export type Scope = Record<string, unknown>
type Node = (s: Scope) => unknown

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) return Number(v)
  return null
}
const fin = (n: number) => (Number.isFinite(n) ? n : null)
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

export const truthy = (v: unknown) => !(v === null || v === undefined || v === false || v === 0 || v === '' || (Array.isArray(v) && !v.length))

export function toText(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

/** Equal by value; objects are equal only as the same text. */
const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null) || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b))

function get(o: unknown, k: unknown): unknown {
  if (Array.isArray(o)) return typeof k === 'number' ? (o[k] ?? null) : k === 'length' ? o.length : null
  if (isObj(o) && Object.hasOwn(o, String(k))) return o[String(k)] ?? null
  return null
}

const when = (v: unknown) => {
  const t = typeof v === 'string' && num(v) === null ? Date.parse(v) : num(v)
  return t === null || Number.isNaN(t) ? null : new Date(t)
}

/** A number from 0 to 1 that looks random but is always the same for the same whole number. */
const noise = (v: number) => {
  const m = 233280
  const n = ((Math.floor(v) % m) + m) % m
  return ((n * n * 7919 + n * 104729 + 49297) % m) / m
}

const FUNCTIONS: Record<string, (...a: unknown[]) => unknown> = {
  count: (v) => (typeof v === 'string' ? v.length : list(v).length),
  sum: (v, f) => list(v).reduce((n: number, x) => n + (num(f === undefined ? x : get(x, f)) ?? 0), 0),
  avg: (v, f) => (list(v).length ? (FUNCTIONS.sum(v, f) as number) / list(v).length : null),
  min: (a, b) => (num(a) === null || num(b) === null ? null : Math.min(num(a)!, num(b)!)),
  max: (a, b) => (num(a) === null || num(b) === null ? null : Math.max(num(a)!, num(b)!)),
  where: (v, f, x) => list(v).filter((d) => same(get(d, f), x)),
  first: (v) => list(v)[0] ?? null,
  last: (v) => list(v).at(-1) ?? null,
  round: (v) => (num(v) === null ? null : Math.floor(num(v)! + 0.5)),
  floor: (v) => (num(v) === null ? null : Math.floor(num(v)!)),
  ceil: (v) => (num(v) === null ? null : Math.ceil(num(v)!)),
  abs: (v) => (num(v) === null ? null : Math.abs(num(v)!)),
  sin: (v) => (num(v) === null ? null : Math.sin(num(v)!)),
  cos: (v) => (num(v) === null ? null : Math.cos(num(v)!)),
  pow: (v, n) => (num(v) === null || num(n) === null ? null : fin(Math.pow(num(v)!, num(n)!))),
  noise: (v) => (num(v) === null ? null : noise(num(v)!)),
  fixed: (v, d) => (num(v) === null ? '' : num(v)!.toFixed(Math.max(0, Math.min(6, num(d) ?? 0)))),
  upper: (v) => toText(v).toUpperCase(),
  lower: (v) => toText(v).toLowerCase(),
  text: (v) => toText(v),
  number: (v) => num(v),
  join: (v, sep, f) => list(v).map((x) => toText(f === undefined ? x : get(x, f))).join(sep === undefined ? ', ' : toText(sep)),
  contains: (v, x) => (Array.isArray(v) ? v.some((y) => same(y, x)) : toText(v).toLowerCase().includes(toText(x).toLowerCase())),
  date: (v) => when(v)?.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) ?? '',
  time: (v) => when(v)?.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) ?? '',
}
export const FUNCTION_NAMES = Object.keys(FUNCTIONS)

type Tok = { k: 'num' | 'str' | 'id' | 'op' | 'end'; v: string }

function tokens(src: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (/\s/.test(c)) {
      i++
      continue
    }
    const n = /^\d+(\.\d+)?/.exec(src.slice(i))
    if (n) {
      out.push({ k: 'num', v: n[0] })
      i += n[0].length
      continue
    }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))
    if (id) {
      out.push({ k: 'id', v: id[0] })
      i += id[0].length
      continue
    }
    if (c === "'" || c === '"') {
      const end = src.indexOf(c, i + 1)
      if (end < 0) throw new Error(`a ${c} is never closed`)
      out.push({ k: 'str', v: src.slice(i + 1, end) })
      i = end + 1
      continue
    }
    const two = src.slice(i, i + 2)
    if (['==', '!=', '<=', '>=', '&&', '||'].includes(two)) {
      out.push({ k: 'op', v: two })
      i += 2
      continue
    }
    if ('+-*/%<>!?:().,[]'.includes(c)) {
      out.push({ k: 'op', v: c })
      i++
      continue
    }
    throw new Error(`“${c}” doesn’t belong there`)
  }
  out.push({ k: 'end', v: '' })
  return out
}

const LEVELS = [['||'], ['&&'], ['==', '!='], ['<', '>', '<=', '>='], ['+', '-'], ['*', '/', '%']]

function apply(op: string, a: unknown, b: unknown): unknown {
  if (op === '==') return same(a, b)
  if (op === '!=') return !same(a, b)
  const x = num(a)
  const y = num(b)
  if (op === '+') return typeof a === 'string' || typeof b === 'string' || x === null || y === null ? toText(a) + toText(b) : x + y
  if (op === '<' || op === '>' || op === '<=' || op === '>=') {
    const [l, r] = x !== null && y !== null ? [x, y] : [toText(a), toText(b)]
    return op === '<' ? l < r : op === '>' ? l > r : op === '<=' ? l <= r : l >= r
  }
  if (x === null || y === null) return null
  return fin(op === '-' ? x - y : op === '*' ? x * y : op === '/' ? x / y : x % y)
}

/** `roots`: the names it may start from (state, data, item…); anything else is a mistake worth saying. */
function compile(src: string, roots?: ReadonlySet<string>): Node {
  const ts = tokens(src)
  let p = 0
  const is = (v: string) => ts[p].k === 'op' && ts[p].v === v
  const eat = (v: string) => {
    if (!is(v)) throw new Error(ts[p].k === 'end' ? `it ends where “${v}” should be` : `“${ts[p].v}” where “${v}” should be`)
    p++
  }
  const ternary = (): Node => {
    const c = level(0)
    if (!is('?')) return c
    p++
    const a = ternary()
    eat(':')
    const b = ternary()
    return (s) => (truthy(c(s)) ? a(s) : b(s))
  }
  const level = (n: number): Node => {
    if (n === LEVELS.length) return unary()
    let a = level(n + 1)
    while (ts[p].k === 'op' && LEVELS[n].includes(ts[p].v)) {
      const op = ts[p++].v
      const l = a
      const r = level(n + 1)
      a = op === '&&' ? (s) => { const v = l(s); return truthy(v) ? r(s) : v } : op === '||' ? (s) => { const v = l(s); return truthy(v) ? v : r(s) } : (s) => apply(op, l(s), r(s))
    }
    return a
  }
  const unary = (): Node => {
    if (is('!')) {
      p++
      const a = unary()
      return (s) => !truthy(a(s))
    }
    if (is('-')) {
      p++
      const a = unary()
      return (s) => {
        const v = num(a(s))
        return v === null ? null : 0 - v
      }
    }
    return postfix()
  }
  const postfix = (): Node => {
    let a = primary()
    for (;;) {
      if (is('.')) {
        p++
        const t = ts[p++]
        if (t.k !== 'id' && t.k !== 'num') throw new Error('a name should follow the dot')
        const o = a
        const key = t.k === 'num' ? Number(t.v) : t.v
        a = (s) => get(o(s), key)
      } else if (is('[')) {
        p++
        const o = a
        const k = ternary()
        eat(']')
        a = (s) => get(o(s), k(s))
      } else return a
    }
  }
  const primary = (): Node => {
    const t = ts[p++]
    if (t.k === 'num') return () => Number(t.v)
    if (t.k === 'str') return () => t.v
    if (t.k === 'op' && t.v === '(') {
      const a = ternary()
      eat(')')
      return a
    }
    if (t.k !== 'id') throw new Error(t.k === 'end' ? 'it ends too soon' : `“${t.v}” doesn’t belong there`)
    if (t.v === 'true') return () => true
    if (t.v === 'false') return () => false
    if (t.v === 'null') return () => null
    if (is('(')) {
      const f = Object.hasOwn(FUNCTIONS, t.v) ? FUNCTIONS[t.v] : null
      if (!f) throw new Error(`there’s no ${t.v}(); there’s ${FUNCTION_NAMES.join(', ')}`)
      p++
      const args: Node[] = []
      while (!is(')')) {
        args.push(ternary())
        if (!is(')')) eat(',')
      }
      p++
      return (s) => f(...args.map((a) => a(s)))
    }
    if (roots && !roots.has(t.v)) throw new Error(`“${t.v}” isn’t something it can read; start with ${[...roots].join(', ')}`)
    return (s) => get(s, t.v)
  }
  const out = ternary()
  if (ts[p].k !== 'end') throw new Error(`“${ts[p].v}” doesn’t belong there`)
  return out
}

/** Text with {{ }} in it, as parts. A single {{ }} on its own keeps its value's type. */
function parts(text: string, roots?: ReadonlySet<string>): (string | Node)[] {
  const out: (string | Node)[] = []
  let i = 0
  for (;;) {
    const a = text.indexOf('{{', i)
    if (a < 0) break
    const b = text.indexOf('}}', a + 2)
    if (b < 0) throw new Error('a {{ is never closed')
    if (a > i) out.push(text.slice(i, a))
    out.push(compile(text.slice(a + 2, b), roots))
    i = b + 2
  }
  if (i < text.length) out.push(text.slice(i))
  return out
}

/** Say what's wrong with some text's {{ }}, or null. */
export function checkText(text: string, roots: readonly string[]): string | null {
  try {
    parts(text, new Set(roots))
    return null
  } catch (err) {
    return (err as Error).message
  }
}

export function fillText(text: string, scope: Scope): unknown {
  if (!text.includes('{{')) return text
  const ps = parts(text)
  if (ps.length === 1 && typeof ps[0] === 'function') return ps[0](scope) ?? null
  return ps.map((x) => (typeof x === 'string' ? x : toText(x(scope)))).join('')
}

/** Fill every string inside a value, keeping its shape. */
export function fill(v: unknown, scope: Scope): unknown {
  if (typeof v === 'string') return fillText(v, scope)
  if (Array.isArray(v)) return v.map((x) => fill(x, scope))
  if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, scope)]))
  return v
}
