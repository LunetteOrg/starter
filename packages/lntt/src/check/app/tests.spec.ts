import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { checkWorld, project } from '../../testing/check.ts'
import { memoryTree } from '../domain/tree.ts'
import { runTests } from './tests.ts'

const ROOT = '/repo'
const { texts, data } = project('clean')
const tree = memoryTree(ROOT, texts)

describe('lntt check tests', () => {
  it.effect('alone passes over a project with no tests section; a check named runs', () =>
    Effect.gen(function* () {
      const run = (check: string | undefined) =>
        runTests(check, { root: ROOT, data: {} }, tree).pipe(Effect.provide(checkWorld().layer))
      assert.deepStrictEqual(
        (yield* run(undefined)).map((x) => `${x.status} ${x.message}`),
        ['NOT RUN the configuration has no tests section'],
      )
      assert.deepStrictEqual(
        (yield* run('levels')).map((x) => `${x.status} ${x.message}`),
        ['NOT RUN tests.levels is not configured'],
      )
    }),
  )

  it.effect('alone runs every check, the named one alone; the lines a base adds are asked with the marking', () =>
    Effect.gen(function* () {
      const world = checkWorld({ texts })
      const run = (check: string | undefined, base?: string) =>
        runTests(check, { root: ROOT, data, ...(base ? { base, attrs: 'merge-base' } : {}) }, tree).pipe(
          Effect.map((results) => [...new Set(results.map((r) => r.check))]),
          Effect.provide(world.layer),
        )
      assert.deepStrictEqual(yield* run(undefined), ['levels', 'focus', 'rules', 'touched'])
      assert.deepStrictEqual(world.changes, [])
      for (const check of ['levels', 'focus', 'rules', 'touched']) {
        assert.deepStrictEqual(yield* run(check, 'main'), [check])
      }
      assert.deepStrictEqual([...new Set(world.changes)], ['lines main merge-base'])
    }),
  )
})
