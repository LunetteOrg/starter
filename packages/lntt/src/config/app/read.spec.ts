import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import * as TestConsole from 'effect/testing/TestConsole'
import { OperatorProfileMemory, ProjectConfigMemory } from '../adapters/memory.ts'
import { printOperator, printPath, printValue } from './read.ts'

// What the read commands print, over the config area's ports in memory.
const world = (data: Record<string, unknown> | null) =>
  Layer.mergeAll(
    ProjectConfigMemory({ data, path: '/p/.agents/config.yml', format: 'yaml' }).layer,
    OperatorProfileMemory({
      profile: { role: 'maintainer', workspace: { agents: ['claude-code'] } },
      sources: ['/h/a', '/h/b'],
    }),
    Layer.fresh(TestConsole.layer),
  )

describe('what the configuration commands print', () => {
  it.effect('the path of the file; a value as one line of JSON; project.phase its default', () =>
    Effect.gen(function* () {
      yield* printPath
      yield* printValue('board')
      yield* printValue('project.phase')
      assert.deepStrictEqual(yield* TestConsole.logLines, [
        '/p/.agents/config.yml',
        '{"provider":"github"}',
        '"production"',
      ])
    }).pipe(Effect.provide(world({ board: { provider: 'github' } }))),
  )

  it.effect('a missing key fails with its name; no file at all fails as NoConfig', () =>
    Effect.gen(function* () {
      const missing = yield* Effect.flip(printValue('board.fields'))
      assert.deepStrictEqual([missing._tag, missing.message], ['ConfigInvalid', 'no board.fields in the configuration'])
      const none = yield* Effect.exit(printValue('board').pipe(Effect.provide(world(null))))
      assert.ok(Exit.isFailure(none) && String(none.cause).includes('NoConfig'))
    }).pipe(Effect.provide(world({ board: {} }))),
  )

  it.effect('the operator: the profile, its sources one per line, or one key', () =>
    Effect.gen(function* () {
      yield* printOperator('profile')
      yield* printOperator('sources')
      yield* printOperator({ key: 'workspace.agents' })
      assert.deepStrictEqual(yield* TestConsole.logLines, [
        '{"role":"maintainer","workspace":{"agents":["claude-code"]}}',
        '/h/a',
        '/h/b',
        '["claude-code"]',
      ])
    }).pipe(Effect.provide(world({}))),
  )
})
