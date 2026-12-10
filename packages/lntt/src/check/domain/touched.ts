// `lntt check tests touched`: the lines the diff changes and the tests that run them, from what
// coverage says of each test file (an lcov report, a run that timed out, no coverage) or from the
// imports. ../app/touched.ts runs the coverage.

import type { Paths } from './paths.ts'
import type { Result } from './results.ts'
import { result } from './scope.ts'
import type { Candidate } from './test-files.ts'

// What a change touches that a test can run.
export const SOURCE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/

// Lines run (count above zero) by file, from an lcov report, keyed by absolute path.
export function parseLcov(p: Pick<Paths, 'join'>, text: string, base: string): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>()
  let current: Set<number> | null = null
  for (const line of text.split('\n')) {
    if (line.startsWith('SF:')) {
      const path = line.slice(3).trim()
      current = new Set()
      out.set(path.startsWith('/') ? path : p.join(base, path), current)
    } else if (line.startsWith('DA:') && current) {
      const [n, hits] = line.slice(3).split(',')
      if (Number(hits) > 0) current.add(Number(n))
    } else if (line === 'end_of_record') current = null
  }
  return out
}

function ranges(lines: number[]): string {
  const sorted = [...lines].sort((a, b) => a - b)
  const parts: string[] = []
  for (let i = 0; i < sorted.length; ) {
    let j = i
    while (sorted[j + 1] === (sorted[j] as number) + 1) j++
    parts.push(i === j ? `${sorted[i]}` : `${sorted[i]}-${sorted[j]}`)
    i = j + 1
  }
  return parts.join(', ')
}

// What coverage says of one test file: the lines it runs, by file; the limit in seconds its run
// went past; or null when its level has no coverage.
export type Coverage = Map<string, Set<number>> | { timedOutAfter: number } | null

// Why the tests of a file come from imports alone: the levels with no coverage, then the runs that
// timed out, their files by limit.
function whyImports(runs: [string, Coverage][]): string {
  const late = new Map<number, string[]>()
  for (const [test, run] of runs) {
    if (run !== null && 'timedOutAfter' in run) {
      late.set(run.timedOutAfter, [...(late.get(run.timedOutAfter) ?? []), test])
    }
  }
  return [
    ...(runs.some(([, run]) => run === null) ? ['no coverage for their level'] : []),
    ...[...late].map(([seconds, tests]) => `coverage timed out after ${seconds} s: ${tests.join(', ')}`),
  ].join('; ')
}

// What one changed file's lines are run by: the tests that import it, and (`covered`, per test)
// what coverage says of each; `covered` is null when no coverage was run.
export function touchedResult(
  file: string,
  lines: Set<number>,
  groups: Candidate[],
  covered: ((test: string) => Coverage) | null,
  scratchRoot: string,
  skipped: boolean,
): Result {
  const all = groups.flatMap((g) => g.files)
  if (all.length === 0) {
    return result('touched', 'INFO', file, null, `lines ${ranges([...lines])}: no test imports this file`)
  }
  const hits = new Map<string, string[]>()
  const runs = all.map((test): [string, Coverage] => [test, covered ? covered(test) : null])
  for (const [test, run] of runs) {
    if (!(run instanceof Map)) continue
    const hit = [...run.entries()].find(([abs]) => abs.endsWith(`/${file}`) || abs === `${scratchRoot}/${file}`)
    for (const n of lines) if (hit?.[1].has(n)) hits.set(`${n}`, [...(hits.get(`${n}`) ?? []), test])
  }
  if (runs.some(([, run]) => !(run instanceof Map))) {
    return result(
      'touched',
      'INFO',
      file,
      null,
      `lines ${ranges([...lines])}: tests that import it, from imports (${skipped ? 'coverage not run' : whyImports(runs)}): ${all.join(', ')}`,
    )
  }
  const byTests = new Map<string, number[]>()
  const unreached: number[] = []
  for (const n of [...lines].sort((a, b) => a - b)) {
    const tests = hits.get(`${n}`)
    if (!tests) unreached.push(n)
    else byTests.set(tests.join(', '), [...(byTests.get(tests.join(', ')) ?? []), n])
  }
  const parts = [...byTests.entries()].map(([tests, ns]) => `lines ${ranges(ns)}: ${tests}`)
  if (unreached.length > 0) parts.push(`lines ${ranges(unreached)}: no test runs them`)
  return result('touched', 'INFO', file, null, parts.join('; '))
}
