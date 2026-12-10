import { assert, describe, it } from '@effect/vitest'
import { type Coverage, parseLcov, touchedResult } from './touched.ts'

describe('what runs the lines a change touches', () => {
  it('from coverage: which tests run each changed line, and which lines no test runs', () => {
    const groups = [{ level: { name: 'unit' } as never, files: ['test/a.test.ts', 'test/b.test.ts'] }]
    const covered = (test: string) =>
      new Map([['/scratch/src/price.ts', new Set(test === 'test/a.test.ts' ? [1, 2] : [2])]])
    assert.strictEqual(
      touchedResult('src/price.ts', new Set([1, 2, 3, 4]), groups, covered, '/scratch', false).message,
      'lines 1: test/a.test.ts; lines 2: test/a.test.ts, test/b.test.ts; lines 3-4: no test runs them',
    )
  })

  it('a coverage run that timed out is said with its file and its limit, beside a level with no coverage', () => {
    const groups = [
      { level: { name: 'unit' } as never, files: ['test/a.test.ts', 'test/b.test.ts'] },
      { level: { name: 'cli' } as never, files: ['test/c.test.ts'] },
      { level: { name: 'e2e' } as never, files: ['test/d.test.ts'] },
    ]
    const message = (runs: Record<string, Coverage>) =>
      touchedResult('src/price.ts', new Set([1]), groups, (test) => runs[test] ?? null, '/scratch', false).message
    const ran = new Map([['/scratch/src/price.ts', new Set([1])]])
    const all = 'test/a.test.ts, test/b.test.ts, test/c.test.ts, test/d.test.ts'
    assert.strictEqual(
      message({
        'test/a.test.ts': { timedOutAfter: 1 },
        'test/b.test.ts': { timedOutAfter: 1 },
        'test/c.test.ts': { timedOutAfter: 300 },
        'test/d.test.ts': ran,
      }),
      `lines 1: tests that import it, from imports (coverage timed out after 1 s: test/a.test.ts, test/b.test.ts; coverage timed out after 300 s: test/c.test.ts): ${all}`,
    )
    assert.strictEqual(
      message({ 'test/a.test.ts': ran, 'test/b.test.ts': ran, 'test/c.test.ts': { timedOutAfter: 300 } }),
      `lines 1: tests that import it, from imports (no coverage for their level; coverage timed out after 300 s: test/c.test.ts): ${all}`,
    )
  })

  it('an lcov report gives the lines run of each file, a relative path read from the base', () => {
    const lcov = 'SF:/abs/a.ts\nDA:1,1\nDA:2,0\nend_of_record\nSF:src/b.ts\nDA:3,4\nend_of_record\n'
    const p = { join: (...parts: string[]) => parts.join('/') }
    assert.deepStrictEqual(
      [...parseLcov(p, lcov, '/base').entries()].map(([f, lines]) => [f, [...lines]]),
      [
        ['/abs/a.ts', [1]],
        ['/base/src/b.ts', [3]],
      ],
    )
  })
})
