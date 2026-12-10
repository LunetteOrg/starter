import { assert, describe, it } from '@effect/vitest'
import { testFails as fails, project, scope, whole } from '../../testing/check.ts'
import { levels } from './levels.ts'

describe('lntt check tests levels', () => {
  it('passes on tests each at one level, and reports the pyramid as information', () => {
    const { texts, data } = project('clean')
    const results = levels(scope(texts, data))
    assert.deepStrictEqual(
      results.filter((x) => x.status === 'PASS').map((x) => x.message),
      ['1 test files, each at exactly one level (unit, component, integration) and opening its harness'],
    )
    assert.deepStrictEqual(
      results.filter((x) => x.status === 'INFO').map((x) => x.message),
      [
        'unit (node): 1 tests in 1 files',
        'component (jsdom): 0 tests in 0 files',
        'integration (node and a real Postgres): 0 tests in 0 files',
      ],
    )
  })

  it('fails a file at no level, a file at two, and a test that does not open its harness', () => {
    const { texts, data } = project('defects')
    const results = levels(scope(texts, data))
    assert.deepStrictEqual(fails(results, 'levels'), [
      'test/integration/no-harness.test.ts:1',
      'test/misc/stray.test.ts:1',
      'test/ui/shared.test.tsx:1',
    ])
    const messages = results.map((x) => x.message).join('\n')
    assert.match(messages, /at no level \(unit, component, component-extra, integration\)/)
    assert.match(messages, /at 2 levels \(component, component-extra\)/)
    assert.match(messages, /does not open its harness \(tx, withTestDb\)/)
  })

  it('tests.ignore takes a file out; a jsdom test that stubs a Web API is listed, never failed', () => {
    const { texts, data } = project('defects')
    const results = levels(scope(texts, data))
    assert.ok(!results.some((x) => x.path === 'test/misc/helper.test.ts'))
    const stub = results.find((x) => x.status === 'INFO' && x.path === 'test/ui/stub.test.tsx')
    assert.strictEqual(stub?.line, 5)
    assert.match(stub?.message ?? '', /candidate: a component test that stubs a Web API/)
  })

  it('with a base the pyramid says what the diff adds to each level', () => {
    const { texts, data } = project('clean')
    const more = {
      ...texts,
      'test/unit/more.test.ts': "import { test } from 'node:test'\ntest('a', () => {})\ntest('b', () => {})\n",
    }
    const results = levels(scope(more, data, whole(more, ['test/unit/more.test.ts'])))
    assert.ok(results.some((x) => x.message === 'unit (node): 3 tests in 2 files; the diff adds 2 tests in 1 files'))
  })

  it('without tests.levels it is NOT RUN, never a silent pass', () => {
    const { texts } = project('clean')
    assert.deepStrictEqual(
      levels(scope(texts, {})).map((x) => `${x.status} ${x.message}`),
      ['NOT RUN tests.levels is not configured'],
    )
  })
})
