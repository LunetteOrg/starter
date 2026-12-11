// The ledger in memory: the texts kept for each branch, as a spec gives them and reads them back.
// `fails` is why the ledger cannot be reached, for every operation.

import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { ClosedLedger } from '../domain/ledger.ts'
import { Ledger, LedgerFailed } from '../ports/ledger.ts'

export interface LedgerState {
  readonly states: Map<string, string>
  readonly closed: Map<string, string>
  fails?: string | null
}

export const ledgerState = (): LedgerState => ({ states: new Map(), closed: new Map() })

// Where a message says a branch's text is.
export const savedAt = (kind: 'state' | 'closed', branch: string) => `${kind} of ${branch}`

export const LedgerMemory = (kept: LedgerState) => {
  const ready = Effect.suspend(() =>
    kept.fails ? Effect.fail(new LedgerFailed({ message: kept.fails })) : Effect.void,
  )
  const saved = (kind: 'state' | 'closed', texts: Map<string, string>) => (branch: string) =>
    Effect.gen(function* () {
      yield* ready
      const text = texts.get(branch)
      const updated = new Date(yield* Clock.currentTimeMillis)
      return text === undefined ? null : { where: savedAt(kind, branch), text, updated }
    })
  return Layer.succeed(Ledger)(
    Ledger.of({
      ready,
      state: saved('state', kept.states),
      closed: saved('closed', kept.closed),
      saveState: (state) => Effect.map(ready, () => void kept.states.set(state.branch, JSON.stringify(state))),
      saveClosed: (branch, closed) =>
        Effect.map(
          ready,
          () => void kept.closed.set(branch, JSON.stringify({ branch, closed } satisfies ClosedLedger)),
        ),
      removeState: (branch) => Effect.map(ready, () => kept.states.delete(branch)),
      removeClosed: (branch) => Effect.map(ready, () => kept.closed.delete(branch)),
      branches: Effect.map(ready, () => [...new Set([...kept.states.keys(), ...kept.closed.keys()])]),
    }),
  )
}
