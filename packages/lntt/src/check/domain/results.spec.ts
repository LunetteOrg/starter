import { assert, describe, it } from '@effect/vitest'
import { failed, formatJson, formatText, type Result } from './results.ts'

describe('the reports', () => {
  const results: Result[] = [
    { area: 'decisions', check: 'index', status: 'PASS', path: null, line: null, message: 'ok' },
    { area: 'decisions', check: 'names', status: 'FAIL', path: 'docs/adr/a.md', line: 1, message: 'bad' },
    { area: 'tests', check: 'levels', status: 'NOT RUN', path: null, line: null, message: 'not configured' },
    { area: 'tests', check: 'levels', status: 'INFO', path: 'a.test.ts', line: null, message: 'figures' },
  ]

  it('the text lists what needs someone first, then the counts', () => {
    assert.strictEqual(
      formatText(results),
      [
        'FAIL     decisions/names  docs/adr/a.md:1 — bad',
        'NOT RUN  tests/levels — not configured',
        'INFO     tests/levels  a.test.ts — figures',
        'PASS     decisions/index — ok',
        'lntt check: 1 PASS, 1 FAIL, 1 NOT RUN',
        '',
      ].join('\n'),
    )
    assert.ok(failed(results))
    assert.ok(!failed(results.filter((r) => r.status !== 'FAIL')))
  })

  it('the JSON is one result per line, in the order of the checks', () => {
    assert.deepStrictEqual(
      formatJson(results)
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l)),
      results,
    )
  })
})
