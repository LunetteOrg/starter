import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as TestClock from 'effect/testing/TestClock'
import { answer, mailboxWorld, send } from '../../testing/messages.ts'
import { waitForAnswer } from './ask.ts'

const world = () => mailboxWorld()

describe('waiting for the answer', () => {
  it.effect('polls every 20 seconds until the answer file appears, and returns its text', () => {
    const w = world()
    return Effect.gen(function* () {
      const sent = yield* send('coordinator', 'q', { topic: 't' })
      const waiting = yield* Effect.forkChild(waitForAnswer(sent))
      yield* TestClock.adjust('40 seconds')
      assert.strictEqual(waiting.pollUnsafe(), undefined, 'still waiting')
      yield* answer(sent.id, 'go ahead')
      yield* TestClock.adjust('20 seconds')
      assert.strictEqual(yield* Fiber.join(waiting), 'go ahead\n')
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('an answer already there is returned without waiting', () => {
    const w = world()
    return Effect.gen(function* () {
      const sent = yield* send('coordinator', 'q', { topic: 't' })
      yield* answer(sent.id, 'done')
      assert.strictEqual(yield* waitForAnswer(sent), 'done\n')
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('the interval is a setting, and a timeout ends the wait with the message left in place', () => {
    const w = world()
    return Effect.gen(function* () {
      const sent = yield* send('coordinator', 'q', { topic: 't' })
      const waiting = yield* Effect.forkChild(Effect.flip(waitForAnswer(sent, { intervalMs: 1000, timeoutMs: 3000 })))
      yield* TestClock.adjust('2 seconds')
      assert.strictEqual(waiting.pollUnsafe(), undefined, 'still waiting at 2 s')
      yield* TestClock.adjust('1 second')
      assert.match((yield* Fiber.join(waiting)).message, /no answer to .* in 3 s; the message is still at /)
      assert.ok(w.fs.text(sent.path))
    }).pipe(Effect.provide(w.layer))
  })
})
