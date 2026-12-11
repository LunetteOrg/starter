import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { AgentFailed, Agents } from '../ports/agents.ts'
import { AgentsSpawn, type Spawn } from './agents-spawn.ts'

const question = { agent: { kind: 'claude', model: 'sonnet' }, prompt: 'p' }
const asking = (spawn: Spawn) =>
  Effect.gen(function* () {
    return yield* (yield* Agents).ask(question)
  }).pipe(Effect.provide(AgentsSpawn(spawn)))

describe('the agents over the Spawn of the caller', () => {
  it.effect("a Spawn that rejects is the agent's failure, with the message of an Error or the value as text", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(asking(() => Promise.reject(new Error('no quota'))))
      assert.instanceOf(error, AgentFailed)
      assert.strictEqual(error.message, 'no quota')
      const text = yield* Effect.flip(asking(() => Promise.reject('killed')))
      assert.strictEqual(text.message, 'killed')
    }),
  )

  it.effect('an agent that cannot be made read-only is a problem; whether a CLI is there is not asked', () => {
    let ran = 0
    const spawn: Spawn = async () => {
      ran++
      return ''
    }
    return Effect.gen(function* () {
      const problems = yield* (yield* Agents).problems([{ kind: 'claude' }, { kind: 'codex' }])
      assert.deepStrictEqual(problems, [
        'codex: codex has no read-only headless mode here; the agents are claude, opencode',
      ])
      assert.strictEqual(ran, 0)
    }).pipe(Effect.provide(AgentsSpawn(spawn)))
  })
})
