import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { CiFilesMemory, CircleCiMemory, CommandsMemory, LocalCommitMemory, MachineMemory } from '../adapters/memory.ts'
import { type Asks, changed, list, nodeVersion, onPath, processed, read, workflow } from '../domain/asks.ts'
import { CiFailed } from '../ports/local-commit.ts'
import { runAsks } from './read-jobs.ts'

const world = (files: Record<string, string> = {}) =>
  Layer.mergeAll(
    CiFilesMemory(files),
    CircleCiMemory((path) => {
      throw new Error(`circleci config process ${path}: unknown orb`)
    }),
    CommandsMemory(undefined, (command) => command === 'pnpm').layer,
    LocalCommitMemory({ changedAgainst: (branch) => Effect.succeed(branch === 'main' ? ['src/a.ts'] : null) }),
    MachineMemory({ node: 'v24.1.0' }),
  )

describe('runAsks', () => {
  it.effect('answers files, directories, workflows, the PATH, the Node version and the changed files', () =>
    Effect.gen(function* () {
      const answers = yield* runAsks(
        (function* (): Asks<unknown[]> {
          return [
            yield* read('/repo/.github/workflows/ci.yml'),
            yield* read('/repo/missing'),
            yield* list('/repo/.github/workflows'),
            yield* list('/repo/nowhere'),
            Object.keys((yield* workflow('ci.yml', 'on: push\njobs: {}\n')).template.events),
            yield* onPath('pnpm'),
            yield* onPath('act'),
            yield* nodeVersion(),
            yield* changed('main'),
          ]
        })(),
      )
      assert.deepStrictEqual(answers, [
        'on: push',
        null,
        ['ci.yml'],
        null,
        ['push'],
        true,
        false,
        'v24.1.0',
        ['src/a.ts'],
      ])
    }).pipe(Effect.provide(world({ '/repo/.github/workflows/ci.yml': 'on: push' }))),
  )

  it.effect('an ask that fails is thrown into the loader, which may catch it; what it throws is a CiFailed', () =>
    Effect.gen(function* () {
      const caught = yield* runAsks(
        (function* (): Asks<string> {
          try {
            yield* processed('a.yml', 'x', {})
            return 'processed'
          } catch (error) {
            return `caught: ${(error as Error).message}`
          }
        })(),
      )
      assert.strictEqual(caught, 'caught: circleci config process a.yml: unknown orb')
      const uncaught = yield* Effect.flip(runAsks(processed('a.yml', 'x', {})))
      assert.instanceOf(uncaught, CiFailed)
      assert.strictEqual(uncaught.message, 'circleci config process a.yml: unknown orb')
      const thrown = yield* Effect.flip(
        runAsks(
          (function* (): Asks<void> {
            yield* read('/x')
            throw new Error('.github/workflows/a.yml: not a workflow')
          })(),
        ),
      )
      assert.deepStrictEqual([thrown._tag, thrown.message], ['CiFailed', '.github/workflows/a.yml: not a workflow'])
    }).pipe(Effect.provide(world())),
  )
})
