// What the ledger keeps of a branch, read for the commands that go on from it.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { closedFindings, roundState } from '../domain/saved.ts'
import { Ledger } from '../ports/ledger.ts'

// One line on stderr, as every command of lntt review says it.
export const say = (line: string) => Console.error(`lntt review: ${line}`)

// The branch's state, null when it has none; one that cannot be read is a failure.
export const savedState = Effect.fnUntraced(function* (branch: string) {
  const saved = yield* (yield* Ledger).state(branch)
  return saved === null ? null : yield* Effect.fromResult(roundState(saved, branch))
})

// The branch's closed findings; ones that cannot be read are none, unsaid: what a summary shows.
export const shownLedger = Effect.fnUntraced(function* (branch: string) {
  const saved = yield* (yield* Ledger).closed(branch)
  return saved === null ? [] : (closedFindings(saved.text, branch) ?? [])
})

// The same, said: what a round or a reply writes over.
export const savedLedger = Effect.fnUntraced(function* (branch: string) {
  const saved = yield* (yield* Ledger).closed(branch)
  if (saved === null) return []
  const closed = closedFindings(saved.text, branch)
  if (closed !== null) return closed
  yield* say(`${saved.where} cannot be read: the branch starts a new ledger`)
  return []
})
