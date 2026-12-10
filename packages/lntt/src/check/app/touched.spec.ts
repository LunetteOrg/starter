import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { checkWorld, project, scope } from '../../testing/check.ts'
import { COPY } from '../adapters/memory.ts'
import { touched } from './touched.ts'

const ROOT = '/repo'

describe('lntt check tests touched', () => {
  const COVERAGE = 'node --test --test-reporter=lcov --test-reporter-destination={out}/lcov.info {files}'
  const levelsWith = (coverage?: string) => ({
    tests: {
      levels: [
        { name: 'unit', files: ['test/*.test.ts'], run: 'node --test {files}', ...(coverage ? { coverage } : {}) },
      ],
    },
  })
  // `touched` with no coverage, as a review round asks it, over the price fixture with `changed`
  // laid over it and the lines of `added`.
  const fromImports = (
    data: Record<string, unknown>,
    changed: Record<string, string>,
    added: Map<string, Set<number>>,
  ) => {
    const texts = { ...project('price').texts, ...changed }
    return touched({ root: ROOT, data, base: 'HEAD~1', coverage: false }, scope(texts, data, added)).pipe(
      Effect.provide(checkWorld({ texts }).layer),
    )
  }

  it.effect('needs a base', () =>
    Effect.gen(function* () {
      const results = yield* touched({ root: ROOT, data: levelsWith() }, scope({}, levelsWith())).pipe(
        Effect.provide(checkWorld().layer),
      )
      assert.deepStrictEqual(
        results.map((x) => `${x.status} ${x.message}`),
        ['NOT RUN needs --base: the lines the diff changes'],
      )
    }),
  )

  it.effect('asked for no coverage, the tests come from imports and the message says which is the case', () =>
    Effect.gen(function* () {
      const added = new Map([['src/price.ts', new Set([1])]])
      const message = (data: Record<string, unknown>) =>
        Effect.map(fromImports(data, {}, added), (list) => list.find((x) => x.path === 'src/price.ts')?.message ?? '')
      assert.match(yield* message(levelsWith(COVERAGE)), /from imports \(coverage not run\): test\/price\.test\.ts/)
      assert.match(yield* message(levelsWith()), /from imports \(no coverage for their level\): test\/price\.test\.ts/)
    }),
  )

  it.effect('a changed file no test imports, a deleted one, and a diff with no source line', () =>
    Effect.gen(function* () {
      const added = new Map([
        ['src/new-orphan.ts', new Set([1])],
        ['src/gone.ts', new Set<number>()],
        ['src/removed.ts', new Set([1])],
        ['docs/note.md', new Set([1])],
      ])
      const results = yield* fromImports(levelsWith(), { 'src/new-orphan.ts': 'export const flag = false\n' }, added)
      assert.deepStrictEqual(
        results.map((x) => `${x.path} ${x.message}`),
        ['src/new-orphan.ts lines 1: no test imports this file', 'src/removed.ts deleted'],
      )
      const none = yield* fromImports(levelsWith(), {}, new Map([['docs/note.md', new Set([1])]]))
      assert.deepStrictEqual(
        none.map((x) => `${x.status} ${x.message}`),
        ['PASS the diff changes no source line'],
      )
    }),
  )

  it.effect('by coverage, each test file runs once, in one copy of the project, gone at the end', () =>
    Effect.gen(function* () {
      const data = levelsWith(COVERAGE)
      const { texts } = project('price')
      const more = {
        ...texts,
        'src/tax.ts': 'export const tax = 1\n',
        'test/price.test.ts': `import '../src/tax.ts'\n${texts['test/price.test.ts']}`,
      }
      const added = new Map([
        ['src/price.ts', new Set([1, 2])],
        ['src/tax.ts', new Set([1])],
      ])
      const ran = new Map([
        [`${COPY}/src/price.ts`, new Set([1])],
        [`${COPY}/src/tax.ts`, new Set([1])],
      ])
      const world = checkWorld({ texts: more, coverage: { 'test/price.test.ts': ran } })
      const results = yield* touched({ root: ROOT, data, base: 'HEAD~1' }, scope(more, data, added)).pipe(
        Effect.provide(world.layer),
      )
      assert.deepStrictEqual(
        results.map((x) => `${x.path} ${x.message}`),
        [
          'src/price.ts lines 1: test/price.test.ts; lines 2: no test runs them',
          'src/tax.ts lines 1: test/price.test.ts',
        ],
      )
      assert.deepStrictEqual(world.runner.ran, ['test/price.test.ts'])
      assert.deepStrictEqual(world.runner.copies, { open: 0, made: 1 })
    }),
  )

  it.effect('no coverage asked, or no level with any: no copy is made', () =>
    Effect.gen(function* () {
      const { texts } = project('price')
      const added = new Map([['src/price.ts', new Set([1])]])
      for (const [data, coverage] of [
        [levelsWith(COVERAGE), false],
        [levelsWith(), true],
      ] as const) {
        const world = checkWorld({ texts })
        yield* touched({ root: ROOT, data, base: 'HEAD~1', coverage }, scope(texts, data, added)).pipe(
          Effect.provide(world.layer),
        )
        assert.strictEqual(world.runner.copies.made, 0)
      }
    }),
  )
})
