// The machine kept awake, in memory: how many times it was asked, or why it cannot be.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { KeepAwake, KeepAwakeFailed } from '../ports/keep-awake.ts'

export interface KeepAwakeState {
  asked: number
  fails?: string
}

export const KeepAwakeMemory = (state: KeepAwakeState) =>
  Layer.succeed(KeepAwake)(
    KeepAwake.of({
      untilExit: Effect.suspend(() => {
        state.asked++
        return state.fails ? Effect.fail(new KeepAwakeFailed({ message: state.fails })) : Effect.void
      }),
    }),
  )
