// `lntt check tests touched`: the lines the diff changes and the tests that run them, from coverage
// on a copy of the project (TestRunner) when a level has it and the caller did not turn it off,
// else from imports. What it says is ../domain/touched.ts.

import * as Effect from 'effect/Effect'
import * as Path from 'effect/Path'
import type { CheckOptions } from '../domain/areas.ts'
import type { Result } from '../domain/results.ts'
import { result, type Scope } from '../domain/scope.ts'
import { type Candidate, candidates, ImportGraph } from '../domain/test-files.ts'
import { type Coverage, SOURCE, touchedResult } from '../domain/touched.ts'
import { ProjectTree } from '../ports/project-tree.ts'
import { TestRunner } from '../ports/test-runner.ts'

export const touched = Effect.fnUntraced(function* (options: CheckOptions, s: Scope) {
  if (s.added === null) return [result('touched', 'NOT RUN', null, null, 'needs --base: the lines the diff changes')]
  if (s.config.levels.length === 0) return [result('touched', 'NOT RUN', null, null, 'tests.levels is not configured')]
  const changed = [...s.added.entries()].filter(
    ([f, lines]) => SOURCE.test(f) && lines.size > 0 && !s.tests.includes(f),
  )
  if (changed.length === 0) return [result('touched', 'PASS', null, null, 'the diff changes no source line')]
  const project = yield* ProjectTree
  const graph = new ImportGraph(yield* Path.Path, s.tree)
  const useCoverage = options.coverage !== false && s.config.levels.some((l) => l.coverage !== null)
  // Coverage a level has and the caller did not ask for, as against a level without any.
  const skipped = (groups: Candidate[]) => !useCoverage && groups.some((g) => g.level.coverage !== null)
  const copy = useCoverage ? yield* (yield* TestRunner).copy(options.root) : null
  // Each test file runs once, whatever the changed files it imports.
  const runs = new Map<string, Coverage>()
  const results: Result[] = []
  for (const [file, lines] of changed) {
    if (!(yield* project.exists(options.root, file))) {
      results.push(result('touched', 'INFO', file, null, 'deleted'))
      continue
    }
    const groups = candidates(s.config, s.tree, file, graph)
    if (copy !== null) {
      for (const g of groups) {
        for (const test of g.files) if (!runs.has(test)) runs.set(test, yield* copy.coverage(g.level, test))
      }
    }
    const covered = copy === null ? null : (test: string) => runs.get(test) ?? null
    results.push(touchedResult(file, lines, groups, covered, copy?.root ?? '', skipped(groups)))
  }
  return results
}, Effect.scoped)
