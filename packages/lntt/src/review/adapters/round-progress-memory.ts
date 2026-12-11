// The progress in memory: the events of the last command that started one, null when there is none. A
// layer is one command: it adds nothing before its own start.

import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { RoundProgress } from '../ports/round-progress.ts'

export type ProgressEvent = Record<string, unknown> & { t: number; type?: string }

export interface ProgressState {
  events: ProgressEvent[] | null
}

export const RoundProgressMemory = (state: ProgressState) =>
  Layer.sync(RoundProgress)(() => {
    let started = false
    return RoundProgress.of({
      start: Effect.sync(() => {
        started = true
        state.events = []
      }),
      started: Effect.sync(() => started),
      emit: (event) =>
        Effect.map(Clock.currentTimeMillis, (t) => {
          if (started) state.events?.push({ t, ...event })
        }),
      remove: Effect.sync(() => {
        const there = state.events !== null
        state.events = null
        return there
      }),
    })
  })
