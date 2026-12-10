// What the checks of `lntt check tests` look at: the project's tests and levels, the project as
// read, and with a base the lines the diff adds.

import type { Result } from './results.ts'
import { type TestsConfig, testFiles, testsConfig } from './test-files.ts'
import type { Tree } from './tree.ts'

export interface Scope {
  config: TestsConfig
  tree: Tree
  files: string[]
  tests: string[]
  // The test files and lines a check looks at: the diff's with a base, every one without.
  touchedTests: string[]
  added: Map<string, Set<number>> | null
}

// What the checks look at; `added` is null without a base.
export function scopeOf(data: Record<string, unknown>, tree: Tree, added: Map<string, Set<number>> | null): Scope {
  const config = testsConfig(data)
  const files = tree.files
  const tests = testFiles(config, files)
  return { config, tree, files, tests, added, touchedTests: added ? tests.filter((t) => added.has(t)) : tests }
}

// Whether the diff adds a line; every line is new without a base.
export function isNew(s: Scope, file: string, line: number): boolean {
  return s.added === null || (s.added.get(file)?.has(line) ?? false)
}

// A result of the area.
export function result(
  check: string,
  status: Result['status'],
  path: string | null,
  line: number | null,
  message: string,
) {
  return { area: 'tests', check, status, path, line, message } satisfies Result
}

// A test file as lines.
export function read(tree: Tree, file: string): string[] {
  return (tree.text(file) ?? '').split('\n')
}

// A line that opens a test.
export const TEST_CALL = /^\s*(?:await\s+)?(?:it|test)(?:\.[A-Za-z]+(?:\([^)]*\))?)*\s*\(/

// A line that is a comment, whole.
export function comment(line: string): boolean {
  return /^\s*(?:\/\/|\*|\/\*)/.test(line)
}

// A project that has not described its tests is not asked to: `lntt check` alone passes over it
// (an explicit check still runs). Its result, before the project is read; null when the checks run.
export function noTestsSection(check: string | undefined, data: Record<string, unknown>): Result[] | null {
  if (check !== undefined || data.tests !== undefined) return null
  return [result('levels', 'NOT RUN', null, null, 'the configuration has no tests section')]
}
