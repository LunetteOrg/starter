// SignalsNode: the Signals port on the process. SIGINT and SIGTERM interrupt the command through the
// runner (src/run-command.ts); SIGHUP (the terminal closed) and SIGQUIT do here, since the step's
// process group, detached, does not get them.

import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import { Signals } from '../ports/signals.ts'

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'] as const

export const SignalsNode = Layer.succeed(Signals)(
  Signals.of({
    stopping: Effect.fnUntraced(function* (effect) {
      const fiber = yield* Effect.forkChild(effect)
      let first: string | null = null
      const handlers = SIGNALS.map((signal) => {
        const handler = () => {
          if (first !== null) return
          first = signal
          process.stderr.write(`lntt ci: interrupted (${signal}): stopping the running step\n`)
          if (signal === 'SIGHUP' || signal === 'SIGQUIT') Effect.runFork(Fiber.interrupt(fiber))
        }
        process.on(signal, handler)
        return [signal, handler] as const
      })
      return yield* Fiber.join(fiber).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            for (const [signal, handler] of handlers) process.off(signal, handler)
          }),
        ),
      )
    }),
  }),
)
