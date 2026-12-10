import { assert, describe, it } from '@effect/vitest'
import { testFails as fails, project, scope, whole } from '../../testing/check.ts'
import { focus } from './focus.ts'
import { rules } from './rules.ts'

describe('lntt check tests focus', () => {
  it('passes on tests that run and assert', () => {
    const { texts, data } = project('clean')
    assert.strictEqual(focus(scope(texts, data))[0]?.status, 'PASS')
  })

  it('finds a .only, a .skip, a todo and a test with no assertion, at their lines', () => {
    const { texts, data } = project('defects')
    const results = focus(scope(texts, data))
    assert.deepStrictEqual(fails(results, 'focus'), [
      'test/unit/focus.test.ts:13',
      'test/unit/focus.test.ts:15',
      'test/unit/focus.test.ts:5',
      'test/unit/focus.test.ts:9',
    ])
    const at = (line: number) => results.find((x) => x.line === line)?.message
    assert.match(at(5) ?? '', /\.only/)
    assert.match(at(9) ?? '', /skipped/)
    assert.match(at(13) ?? '', /todo/)
    assert.match(at(15) ?? '', /no assertion/)
  })

  it('a run-time t.skip with a written reason passes, one without a reason fails', () => {
    const { texts, data } = project('clean')
    const run = (skip: string) =>
      fails(
        focus(
          scope(
            {
              ...texts,
              'test/unit/runtime.test.ts': `import assert from 'node:assert/strict'\nimport { test } from 'node:test'\ntest('x', (t) => {\n  ${skip}\n  assert.ok(true)\n})\n`,
            },
            data,
          ),
        ),
        'focus',
      )
    assert.deepStrictEqual(run("t.skip('the free model is at its usage limit')"), [])
    assert.deepStrictEqual(run(`t.skip(\`the limit: \${reason}\`)`), [])
    assert.deepStrictEqual(run('t.skip()'), ['test/unit/runtime.test.ts:4'])
    assert.deepStrictEqual(run("t.skip('')"), ['test/unit/runtime.test.ts:4'])
    assert.deepStrictEqual(run("t.skip('  ')"), ['test/unit/runtime.test.ts:4'])
    assert.deepStrictEqual(run('t.skip(reason)'), ['test/unit/runtime.test.ts:4'])
    assert.deepStrictEqual(run(`t.skip(\`\${reason}\`)`), ['test/unit/runtime.test.ts:4'])
    assert.deepStrictEqual(run("t.skip('why'); t.skip()"), ['test/unit/runtime.test.ts:4'])
    assert.deepStrictEqual(run("t.skip('why'); test.skip('x', () => {})"), ['test/unit/runtime.test.ts:4'])
    assert.deepStrictEqual(run("t.skip('a'); t.skip('b')"), [])
    assert.deepStrictEqual(run("t.skip('skip: true, so say the notes')"), [])
  })

  it("with a base, a skip or a todo that was already there is not the diff's", () => {
    const { texts, data } = project('defects')
    const added = { ...texts, 'test/unit/new.test.ts': "import { test } from 'node:test'\ntest.skip('x', () => {})\n" }
    // the file the diff touches only: new.test.ts, whose skip is new
    assert.deepStrictEqual(fails(focus(scope(added, data, whole(added, ['test/unit/new.test.ts']))), 'focus'), [
      'test/unit/new.test.ts:2',
    ])
  })

  it("a defect on a line the diff did not add is the diff's only when it is a .only", () => {
    const { texts, data } = project('defects')
    const last = (f: string) => (texts[f] as string).split('\n').length
    const added = new Map([
      ['test/unit/focus.test.ts', new Set([last('test/unit/focus.test.ts')])],
      ['test/unit/mocks.test.ts', new Set([last('test/unit/mocks.test.ts')])],
    ])
    const s = scope(texts, data, added)
    assert.deepStrictEqual(fails(focus(s), 'focus'), ['test/unit/focus.test.ts:5'])
    assert.ok(!rules(s).some((x) => x.path === 'test/unit/mocks.test.ts'))
  })
})
