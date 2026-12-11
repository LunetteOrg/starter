import { assert, describe, it } from '@effect/vitest'
import * as Deferred from 'effect/Deferred'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as TestClock from 'effect/testing/TestClock'
import { AgentsMemory } from '../adapters/agents-memory.ts'
import type { AgentProgress, AgentQuestion, HeadlessAgent } from '../domain/agent.ts'
import { askAll } from './ask-agents.ts'

// Agents that answer `re <prompt>` after the minutes `after` gives each prompt.
const memoryAgents = (after: Record<string, number> = {}) =>
  AgentsMemory({ answer: (q) => `re ${q.prompt}`, after: (q) => after[q.prompt] ?? 0 })

const claude: HeadlessAgent = { kind: 'claude' }
const optional: HeadlessAgent = { kind: 'claude', optional: true }
const q = (prompt: string, agent = claude): AgentQuestion => ({ agent, prompt, label: prompt })

const prompts = (asked: AgentQuestion[]) => asked.map(({ prompt }) => prompt)

const recorded = () => {
  const events: string[] = []
  const progress = (event: AgentProgress) =>
    Effect.sync(() => {
      events.push(`${event.type} ${event.label}${event.type === 'end' ? ` ${event.ms}` : ''}`)
    })
  return { events, progress }
}

describe('askAll', () => {
  it.effect('a stop already done starts no agent: each answer is its reason, with no start', () => {
    const agents = memoryAgents()
    return Effect.gen(function* () {
      const stop = yield* Deferred.make<string>()
      yield* Deferred.succeed(stop, 'the round took longer than 60 minutes')
      const { events, progress } = recorded()
      const answers = yield* askAll([q('A'), q('B')], { stop, progress })
      assert.deepStrictEqual(answers, [
        { ok: false, error: 'the round took longer than 60 minutes' },
        { ok: false, error: 'the round took longer than 60 minutes' },
      ])
      assert.deepStrictEqual(
        agents.asked.map((q) => q.prompt),
        [],
      )
      assert.deepStrictEqual(events, ['end A 0', 'end B 0'])
    }).pipe(Effect.provide(agents.layer))
  })

  it.effect('a stop releases the running agent, and the one waiting for its slot never starts', () => {
    const agents = memoryAgents({ A: 30, B: 30 })
    return Effect.gen(function* () {
      const stop = yield* Deferred.make<string>()
      const { events, progress } = recorded()
      const fiber = yield* Effect.forkChild(askAll([q('A'), q('B')], { stop, perProvider: 1, progress }))
      yield* TestClock.adjust(Duration.minutes(10))
      yield* Deferred.succeed(stop, 'stopped')
      const answers = yield* Fiber.join(fiber)
      assert.deepStrictEqual(answers, [
        { ok: false, error: 'stopped' },
        { ok: false, error: 'stopped' },
      ])
      assert.deepStrictEqual(
        agents.asked.map((q) => q.prompt),
        ['A'],
      )
      assert.deepStrictEqual(prompts(agents.released), ['A'])
      assert.deepStrictEqual(events, ['start A', `end A ${10 * 60_000}`, 'end B 0'])
    }).pipe(Effect.provide(agents.layer))
  })

  it.effect('the grace starts when the last required agent answers, not the first', () => {
    const agents = memoryAgents({ fast: 1, slow: 10, extra: 60 })
    return Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        askAll([q('fast'), q('slow'), q('extra', optional)], { optionalGraceMs: 2 * 60_000 }),
      )
      // The first required answered 2 minutes ago: the optional one still runs.
      yield* TestClock.adjust(Duration.minutes(3))
      assert.deepStrictEqual(agents.released, [])
      // The last required answers at 10, the grace ends at 12.
      yield* TestClock.adjust(Duration.minutes(8.5))
      assert.deepStrictEqual(agents.released, [])
      yield* TestClock.adjust(Duration.minutes(0.5))
      const answers = yield* Fiber.join(fiber)
      assert.deepStrictEqual(
        answers.map((a) => (a.ok ? a.reply.text : a.error)),
        ['re fast', 're slow', 'stopped: the other agents answered 120s before'],
      )
      assert.deepStrictEqual(prompts(agents.released), ['extra'])
    }).pipe(Effect.provide(agents.layer))
  })

  it.effect('an agent that gives no answer is a failure in its place', () => {
    const agents = AgentsMemory({ answer: (q) => (q.prompt === 'B' ? new Error('exited 1') : `re ${q.prompt}`) })
    return Effect.gen(function* () {
      const answers = yield* askAll([q('A'), q('B'), q('C')])
      assert.deepStrictEqual(
        answers.map((a) => (a.ok ? a.reply.text : a.error)),
        ['re A', 'exited 1', 're C'],
      )
    }).pipe(Effect.provide(agents.layer))
  })
})
