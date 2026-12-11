import { assert, describe, it } from '@effect/vitest'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import * as TestClock from 'effect/testing/TestClock'
import * as TestConsole from 'effect/testing/TestConsole'
import { PidsMemory } from '../../worktree/adapters/memory.ts'
import { type ProgressState, RoundProgressMemory } from '../adapters/round-progress-memory.ts'
import { SubagentsMemory } from '../adapters/subagents-memory.ts'
import { RoundProgress } from '../ports/round-progress.ts'
import { Subagents } from '../ports/subagents.ts'
import { reporting } from './reporter.ts'

const LABEL = 'code · claude sonnet'

function setup() {
  const progress: ProgressState = { events: null }
  const layer = Layer.mergeAll(
    RoundProgressMemory(progress),
    PidsMemory({ self: 7, running: [] }),
    Layer.fresh(TestConsole.layer),
  )
  const events = () => progress.events ?? []
  const running = Effect.map(TestConsole.errorLines, (lines) =>
    lines.map(String).filter((line) => line.includes('running')),
  )
  return { layer, events, running }
}

const answered = {
  type: 'end' as const,
  index: 0,
  label: LABEL,
  optional: false,
  ms: 2000,
  answer: { ok: true as const, reply: { text: 'no findings', session: 's', tokens: 1500, cost: null } },
}

describe('the reporter of lntt review', () => {
  it.effect(
    'a beat every 15 seconds in the progress file; stderr hears every second one, and only while an agent runs',
    () => {
      const { layer, events, running } = setup()
      return Effect.gen(function* () {
        yield* (yield* RoundProgress).start
        const beats = () => events().map((e) => e.running)
        yield* Effect.scoped(
          Effect.gen(function* () {
            const report = yield* reporting()
            yield* TestClock.adjust(Duration.millis(14_999))
            assert.deepStrictEqual(beats(), [], 'no beat before 15 seconds')
            yield* TestClock.adjust(Duration.millis(1))
            yield* TestClock.adjust(Duration.seconds(15))
            assert.deepStrictEqual(beats(), [0, 0])
            assert.deepStrictEqual(yield* running, [], 'nothing runs, nothing to say')

            report.progress({ type: 'start', index: 0, label: LABEL, optional: false })
            yield* report.flush
            yield* TestClock.adjust(Duration.seconds(15))
            assert.deepStrictEqual(
              events()
                .filter((e) => e.type === 'beat')
                .map((e) => e.running),
              [0, 0, 1],
            )
            assert.deepStrictEqual(yield* running, [], 'the third beat is not heard on stderr')
            yield* TestClock.adjust(Duration.seconds(15))
            assert.deepStrictEqual(yield* running, [`lntt review: running 1 (1m00s): ${LABEL}`])
          }),
        )
        const after = events().length
        yield* TestClock.adjust(Duration.seconds(30))
        assert.strictEqual(events().length, after, 'no beat once its scope is closed')
      }).pipe(Effect.provide(layer))
    },
  )

  it.effect('what askAll reports is written in order, and all of it before the scope closes', () => {
    const { layer, events } = setup()
    return Effect.gen(function* () {
      yield* (yield* RoundProgress).start
      yield* Effect.scoped(
        Effect.gen(function* () {
          const report = yield* reporting()
          report.phase([LABEL])
          report.progress({ type: 'start', index: 0, label: LABEL, optional: false })
          report.progress(answered)
          report.progress({ type: 'start', index: 1, label: 'verify f1 · claude opus', optional: true })
          report.progress({
            ...answered,
            index: 1,
            label: 'verify f1 · claude opus',
            optional: true,
            answer: { ok: false, error: 'boom' },
          })
        }),
      )
      assert.deepStrictEqual(
        events().map((e) => [e.type, e.phase, e.outcome]),
        [
          ['phase', 'reviewers', undefined],
          ['start', 'reviewers', undefined],
          ['end', 'reviewers', 'done'],
          ['start', 'verify', undefined],
          ['end', 'verify', 'skipped'],
        ],
      )
      assert.deepStrictEqual((yield* TestConsole.errorLines).map(String), [
        `lntt review: start ${LABEL}`,
        `lntt review: done ${LABEL} in 2s (1.5k tokens)`,
        'lntt review: start verify f1 · claude opus',
        'lntt review: skipped verify f1 · claude opus in 2s: boom',
      ])
    }).pipe(Effect.provide(layer))
  })

  it.effect('each agent is heard as a subagent of its own pid, and is closed once all is written', () => {
    const { layer, events } = setup()
    const heard: string[] = []
    return Effect.gen(function* () {
      yield* (yield* RoundProgress).start
      yield* Effect.scoped(
        Effect.gen(function* () {
          // The subagents are a resource of the scope the reporter runs in, acquired before it
          // (src/review/app/round.ts): released after it.
          yield* Effect.addFinalizer(() => Effect.sync(() => void heard.push(`${events().length} events written`)))
          const report = yield* reporting(yield* (yield* Subagents).open('/w'))
          report.progress({ type: 'start', index: 0, label: LABEL, optional: false })
          report.progress(answered)
        }),
      )
      assert.deepStrictEqual(heard, [
        'open /w',
        `start lntt-review-7-reviewers-0 ${LABEL}`,
        'stop lntt-review-7-reviewers-0 answered',
        'close',
        '2 events written',
      ])
    }).pipe(Effect.provide(Layer.merge(layer, SubagentsMemory({ shown: true, heard }))))
  })

  it.effect('a reply is its own phase', () => {
    const { layer, events } = setup()
    return Effect.gen(function* () {
      yield* (yield* RoundProgress).start
      yield* Effect.scoped(
        Effect.gen(function* () {
          const report = yield* reporting()
          report.phase(['reply f1 · claude sonnet'])
          report.progress({ type: 'start', index: 0, label: 'reply f1 · claude sonnet', optional: false })
        }),
      )
      assert.deepStrictEqual(
        events().map((e) => [e.type, e.phase]),
        [
          ['phase', 'reply'],
          ['start', 'reply'],
        ],
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect('a write that dies fails the flush with its defect, instead of leaving it waiting', () => {
    const dying = Layer.effect(RoundProgress)(
      Effect.map(RoundProgress, (progress) =>
        RoundProgress.of({ ...progress, emit: () => Effect.die(new Error('a bug of lntt')) }),
      ),
    ).pipe(Layer.provide(setup().layer))
    const layer = Layer.mergeAll(dying, PidsMemory({ self: 7, running: [] }), Layer.fresh(TestConsole.layer))
    return Effect.gen(function* () {
      const ending = yield* Effect.exit(
        Effect.scoped(
          Effect.gen(function* () {
            const report = yield* reporting()
            report.phase([LABEL])
            yield* report.flush
          }),
        ),
      )
      assert.ok(Exit.isFailure(ending))
      assert.match(String(Exit.isFailure(ending) && ending.cause), /a bug of lntt/)
    }).pipe(Effect.provide(layer))
  })
})
