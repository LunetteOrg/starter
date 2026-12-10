import { assert, describe, it } from '@effect/vitest'
import { isTestFile, levelsOf, testFiles, testsConfig } from './test-files.ts'

const CONFIG = testsConfig({
  tests: {
    ignore: ['test/fixtures/**'],
    levels: [
      { name: 'unit', files: ['src/**/*.spec.ts'] },
      { name: 'cli', files: ['test/*.test.ts'] },
    ],
  },
})

describe('the tests as tests.levels describes them', () => {
  it('the defaults of a level, and no section is no levels', () => {
    assert.deepStrictEqual(testsConfig({}), { levels: [], rules: [], ignore: [], assertions: [] })
    const [unit] = CONFIG.levels
    assert.deepStrictEqual(unit, {
      name: 'unit',
      files: ['src/**/*.spec.ts'],
      exclude: [],
      environment: null,
      harness: [],
    })
  })

  it('a test file is named like one or sits at a level, less what is ignored and what is no code', () => {
    assert.ok(isTestFile(CONFIG, 'src/a.spec.ts'))
    assert.ok(isTestFile(CONFIG, 'other/b.test.js'))
    assert.ok(!isTestFile(CONFIG, 'test/fixtures/x.test.ts'))
    assert.deepStrictEqual(testFiles(CONFIG, ['a.test.md', 'src/a.spec.ts', 'src/a.ts']), ['src/a.spec.ts'])
    assert.deepStrictEqual(
      levelsOf(CONFIG, 'test/x.test.ts').map((l) => l.name),
      ['cli'],
    )
  })
})
