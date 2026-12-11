// The subagents of a round in memory: what was heard of each, in order, and the end of the scope that
// holds them. `shown` false: nothing shows them.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { Subagents } from '../ports/subagents.ts'

export interface SubagentsState {
  shown: boolean
  readonly heard: string[]
}

export const SubagentsMemory = (state: SubagentsState) =>
  Layer.succeed(Subagents)(
    Subagents.of({
      open: (root) =>
        Effect.suspend(() => {
          if (!state.shown) return Effect.succeed(null)
          state.heard.push(`open ${root}`)
          return Effect.acquireRelease(
            Effect.succeed({
              start: (id: string, label: string) => void state.heard.push(`start ${id} ${label}`),
              stop: (id: string, _label: string, message: string) => void state.heard.push(`stop ${id} ${message}`),
            }),
            () => Effect.sync(() => void state.heard.push('close')),
          )
        }),
    }),
  )
