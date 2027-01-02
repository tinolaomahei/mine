// The page language, against the cases the Android app is held to as well.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { checkText, fillText } from '../src/shared/expr.ts'

const spec = JSON.parse(readFileSync(new URL('../../spec/mobile-expressions.json', import.meta.url), 'utf8'))

for (const [text, want] of spec.cases) test(text, () => assert.deepEqual(fillText(text, spec.scope), want))
for (const text of spec.broken) test(`broken: ${text}`, () => assert.ok(checkText(text, Object.keys(spec.scope))))
