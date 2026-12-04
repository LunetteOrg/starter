import { assert, describe, it } from '@effect/vitest'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as TestConsole from 'effect/testing/TestConsole'
import { ProjectConfigMemory } from '../../config/adapters/memory.ts'
import { type DocumentQuery, PendingQuery } from '../../ports/document.ts'
import { CliTest } from '../../testing/cli.ts'
import { WorkspaceMemory } from '../adapters/memory.ts'
import { EnvLayer, env } from './env.ts'

// lntt env's Command over Command.runWith, on a workspace in memory given through EnvLayer: what it
// prints in each mode, the query it leaves for src/main.ts, and a failure labelled with its
// command. What the slot is and how the ports are computed is in ../domain/ and ../adapters/.

const lnttEnv = (slot: number, config: Record<string, unknown>, ...args: string[]) => {
  const pending: { query: DocumentQuery | null } = { query: null }
  const layer = Layer.mergeAll(WorkspaceMemory({ slot }), ProjectConfigMemory({ data: config }).layer)
  return Effect.gen(function* () {
    const exit = yield* Effect.flip(Command.runWith(env, { version: 'test' })(args)).pipe(Effect.option)
    return {
      error: exit._tag === 'Some' ? exit.value : null,
      out: (yield* TestConsole.logLines).join('\n'),
      query: pending.query,
    }
  }).pipe(
    Effect.provideService(EnvLayer, layer),
    Effect.provideService(PendingQuery, pending),
    Effect.provide(Layer.mergeAll(CliTest, Layer.fresh(TestConsole.layer))),
  )
}

const PORTS = { local: { ports: { web: 3000, api: 4000 } } }

describe('lntt env', () => {
  it.effect('prints LNTT_SLOT and a port for each base port, one NAME=value line each', () =>
    Effect.gen(function* () {
      const r = yield* lnttEnv(2, PORTS)
      assert.strictEqual(r.error, null)
      assert.strictEqual(r.out, 'LNTT_SLOT=2\nPORT_API=4020\nPORT_WEB=3020')
      assert.strictEqual((yield* lnttEnv(0, {})).out, 'LNTT_SLOT=0')
    }),
  )

  it.effect('--json prints one JSON object', () =>
    Effect.gen(function* () {
      const r = yield* lnttEnv(1, PORTS, '--json')
      assert.deepStrictEqual(JSON.parse(r.out), { LNTT_SLOT: 1, PORT_API: 4010, PORT_WEB: 3010 })
    }),
  )

  it.effect('--query prints nothing itself: it leaves the query on the --json document to src/main.ts', () =>
    Effect.gen(function* () {
      const r = yield* lnttEnv(1, PORTS, '--query', '.PORT_WEB')
      assert.strictEqual(r.out, '')
      assert.deepStrictEqual(r.query, {
        input: '{"LNTT_SLOT":1,"PORT_API":4010,"PORT_WEB":3010}',
        expression: '.PORT_WEB',
        json: false,
        command: 'lntt env',
      })
      const json = yield* lnttEnv(1, PORTS, '--json', '--query', '.')
      assert.strictEqual(json.out, '')
      assert.strictEqual(json.query?.json, true, '--json too: jq prints JSON values')
    }),
  )

  it.effect('a port past 65535 is a failure labelled with the command', () =>
    Effect.gen(function* () {
      const r = yield* lnttEnv(9, { local: { ports: { web: 65_500 } } })
      assert.ok(r.error !== null && !CliError.isCliError(r.error))
      assert.match((r.error as { message: string }).message, /^lntt env: local\.ports\.web \(65500\) gives 65590/)
      assert.strictEqual(r.out, '')
    }),
  )
})
