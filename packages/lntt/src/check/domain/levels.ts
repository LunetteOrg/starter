// `lntt check tests levels`: each test file at exactly one level, opening what its level needs, and
// the pyramid.

import type { Result } from './results.ts'
import { isNew, read, result, type Scope, TEST_CALL } from './scope.ts'
import { type Level, levelsOf } from './test-files.ts'

function words(names: string[]): RegExp {
  return new RegExp(`\\b(?:${names.map((n) => n.replace(/\$/g, '\\$')).join('|')})\\b`)
}

// A jsdom test that stubs a Web API drives the stub: whether that is the lowest level
// that can fail for the right reason is the reviewer's call; this lists the candidates.
const STUBBED_API =
  /\bstubGlobal\b|\b(?:Intersection|Resize|Mutation)Observer\b|\bgetBoundingClientRect\b|\bscrollIntoView\b/

function countTests(lines: string[]): number {
  return lines.filter((l) => TEST_CALL.test(l)).length
}

export function levels(s: Scope): Result[] {
  if (s.config.levels.length === 0) return [result('levels', 'NOT RUN', null, null, 'tests.levels is not configured')]
  const out: Result[] = []
  const names = s.config.levels.map((l) => l.name).join(', ')
  let problems = 0
  const perLevel = new Map<string, { files: number; tests: number; addedFiles: number; addedTests: number }>()
  for (const level of s.config.levels) perLevel.set(level.name, { files: 0, tests: 0, addedFiles: 0, addedTests: 0 })
  for (const file of s.tests) {
    const lines = read(s.tree, file)
    const at = levelsOf(s.config, file)
    if (at.length !== 1) {
      problems++
      out.push(
        result(
          'levels',
          'FAIL',
          file,
          1,
          at.length === 0
            ? `a test file at no level (${names}): add it to a level's files`
            : `a test file at ${at.length} levels (${at.map((l) => l.name).join(', ')}): a level's exclude must take it out of all but one`,
        ),
      )
      continue
    }
    const level = at[0] as Level
    const text = lines.join('\n')
    if (level.harness.length > 0 && !words(level.harness).test(text)) {
      problems++
      out.push(
        result(
          'levels',
          'FAIL',
          file,
          1,
          `a ${level.name} test that does not open its harness (${level.harness.join(', ')}): it does not integrate; move it to a lower level or use the harness`,
        ),
      )
    }
    if (/jsdom|happy-dom/.test(level.environment ?? '') && STUBBED_API.test(text)) {
      const stubbed = lines.findIndex((l) => STUBBED_API.test(l)) + 1
      out.push(
        result(
          'levels',
          'INFO',
          file,
          stubbed,
          `candidate: a ${level.name} test that stubs a Web API: is the assertion on the code or on the stub?`,
        ),
      )
    }
    const tally = perLevel.get(level.name) as { files: number; tests: number; addedFiles: number; addedTests: number }
    tally.files++
    tally.tests += countTests(lines)
    if (s.added?.has(file)) {
      tally.addedFiles++
      tally.addedTests += lines.filter((l, i) => TEST_CALL.test(l) && isNew(s, file, i + 1)).length
    }
  }
  for (const level of s.config.levels) {
    const t = perLevel.get(level.name) as { files: number; tests: number; addedFiles: number; addedTests: number }
    const added = s.added ? `; the diff adds ${t.addedTests} tests in ${t.addedFiles} files` : ''
    out.push(
      result(
        'levels',
        'INFO',
        null,
        null,
        `${level.name}${level.environment ? ` (${level.environment})` : ''}: ${t.tests} tests in ${t.files} files${added}`,
      ),
    )
  }
  if (problems === 0) {
    out.push(
      result(
        'levels',
        'PASS',
        null,
        null,
        `${s.tests.length} test files, each at exactly one level (${names}) and opening its harness`,
      ),
    )
  }
  return out
}
