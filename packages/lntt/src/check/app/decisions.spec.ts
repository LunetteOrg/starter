import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { WorkingDir } from '../../ports/working-dir.ts'
import { checkWorld } from '../../testing/check.ts'
import { fixture } from '../../testing/fixtures.ts'
import { memoryTree } from '../domain/tree.ts'
import { checkDecisions, decisionBoardRefs, decisionFigures } from './decisions.ts'

const ROOT = '/repo'
const texts = fixture('decisions/clean')
const tree = memoryTree(ROOT, texts)
const ADR = { path: 'docs/adr', index: 'docs/adr/README.md', template: 'docs/adr/template.md' }
const PROCESS = { path: 'docs/process', index: 'docs/process/README.md', boardReferences: false }
const data = { recording: { logs: { adr: ADR, process: PROCESS } } }
const files = [{ status: 'M', path: 'docs/adr/storage.md', from: null }]

describe('the decision logs, read through the ports', () => {
  it.effect('with a base, the change is asked once and limits the checks to its records', () =>
    Effect.gen(function* () {
      const world = checkWorld({ changes: { files } })
      const options = { root: ROOT, data, base: 'main', attrs: 'merge-base' }
      const results = yield* checkDecisions(options, tree, { figures: false }).pipe(Effect.provide(world.layer))
      assert.deepStrictEqual(
        results.filter((r) => r.check === 'inventory').map((r) => `${r.path} ${r.message}`),
        ['docs/adr/storage.md adr record, modified'],
      )
      assert.deepStrictEqual(world.changes, ['files main merge-base'])
    }),
  )

  it.effect('with no base, files given, or no recording section, git is not asked', () =>
    Effect.gen(function* () {
      const world = checkWorld()
      yield* Effect.gen(function* () {
        yield* checkDecisions({ root: ROOT, data }, tree, { figures: true })
        yield* decisionFigures({ root: ROOT, data, base: 'main' }, tree, ['docs/adr/storage.md'])
        const none = { root: ROOT, data: {}, base: 'main' }
        const said = [
          ...(yield* checkDecisions(none, tree, { figures: true })),
          ...(yield* decisionFigures(none, tree, [])),
          ...(yield* decisionBoardRefs(none, tree, [])),
        ]
        assert.deepStrictEqual(
          [...new Set(said.map((r) => `${r.status} ${r.message}`))],
          ['NOT RUN no recording section in the configuration'],
        )
      }).pipe(Effect.provide(world.layer))
      assert.deepStrictEqual(world.changes, [])
    }),
  )

  it.effect('the figures of the records a change touches', () =>
    Effect.gen(function* () {
      const world = checkWorld({ changes: { files } })
      const results = yield* decisionFigures({ root: ROOT, data, base: 'main' }, tree, []).pipe(
        Effect.provide(world.layer),
      )
      assert.deepStrictEqual([...new Set(results.map((r) => r.path))], ['docs/adr/storage.md'])
    }),
  )

  it.effect('the files given to board-refs are named from the working directory', () =>
    Effect.gen(function* () {
      const cited = memoryTree(ROOT, { ...texts, 'docs/process/review.md': '# Review\n\nSee #3.\n' })
      const results = yield* decisionBoardRefs({ root: ROOT, data }, cited, ['process/review.md']).pipe(
        Effect.provideService(WorkingDir, `${ROOT}/docs`),
        Effect.provide(checkWorld().layer),
      )
      assert.deepStrictEqual(
        results.map((r) => `${r.status} ${r.path}:${r.line}`),
        ['FAIL docs/process/review.md:3'],
      )
    }),
  )
})
