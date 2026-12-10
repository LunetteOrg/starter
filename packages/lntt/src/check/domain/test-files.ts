// The project's tests as `tests.levels` describes them: which files are tests, the level each sits at.

import { matchesGlob } from './glob.ts'

// A level as the checks read it. The commands that run it (`run`, `coverage`, `cwd`,
// `timeoutSeconds`) are for whoever runs the tests: no check reads them.
export interface Level {
  name: string
  files: string[]
  exclude: string[]
  environment: string | null
  harness: string[]
}

export interface Rule {
  name: string
  pattern: string
  files: string[]
  message: string | null
  anchor: string
  assertedBy: string | null
}

export interface TestsConfig {
  levels: Level[]
  rules: Rule[]
  ignore: string[]
  assertions: string[]
}

type Raw = Partial<Record<string, unknown>>

// The `tests` section, with its defaults; no section is no levels and no rules.
export function testsConfig(data: Record<string, unknown>): TestsConfig {
  const tests = (data.tests ?? {}) as { levels?: Raw[]; rules?: Raw[]; ignore?: string[]; assertions?: string[] }
  return {
    ignore: tests.ignore ?? [],
    assertions: tests.assertions ?? [],
    levels: (tests.levels ?? []).map((l) => ({
      name: l.name as string,
      files: l.files as string[],
      exclude: (l.exclude as string[] | undefined) ?? [],
      environment: (l.environment as string | undefined) ?? null,
      harness: (l.harness as string[] | undefined) ?? [],
    })),
    rules: (tests.rules ?? []).map((r) => ({
      name: r.name as string,
      pattern: r.pattern as string,
      files: (r.files as string[] | undefined) ?? [],
      message: (r.message as string | undefined) ?? null,
      anchor: r.anchor as string,
      assertedBy: (r.assertedBy as string | undefined) ?? null,
    })),
  }
}

export function inLevel(level: Level, file: string): boolean {
  return level.files.some((g) => matchesGlob(file, g)) && !level.exclude.some((g) => matchesGlob(file, g))
}

// What names a test file whatever the levels say, so a test no level takes is found.
const TEST_NAME = ['**/*.test.*', '**/*.spec.*']

export function isTestFile(config: TestsConfig, file: string): boolean {
  if (config.ignore.some((g) => matchesGlob(file, g))) return false
  return TEST_NAME.some((g) => matchesGlob(file, g)) || config.levels.some((l) => inLevel(l, file))
}

// The levels a test file sits at: exactly one is right.
export function levelsOf(config: TestsConfig, file: string): Level[] {
  return config.levels.filter((l) => inLevel(l, file))
}

// Files that cannot hold a test: data a test file's name may sit in.
export const NOT_CODE = /\.(md|json|jsonc|ya?ml|txt|snap|png|svg|css)$/

export function testFiles(config: TestsConfig, files: string[]): string[] {
  return files.filter((f) => !NOT_CODE.test(f) && isTestFile(config, f))
}
