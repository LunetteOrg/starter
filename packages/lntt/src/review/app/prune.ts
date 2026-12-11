// `lntt review status --prune`: the states and closed findings of branches that are gone
// (../domain/prune.ts). `dry` says what would go.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { pruneReason } from '../domain/prune.ts'
import { listed } from '../domain/status.ts'
import { Ledger } from '../ports/ledger.ts'
import { ReviewedBranch } from '../ports/reviewed-branch.ts'

export const prune = Effect.fnUntraced(function* (dry: boolean) {
  const ledger = yield* Ledger
  yield* ledger.ready
  const refs = yield* (yield* ReviewedBranch).refs
  let gone = 0
  for (const branch of (yield* ledger.branches).sort()) {
    const reason = pruneReason(branch, refs)
    if (reason === null) continue
    gone++
    if (dry) {
      yield* Console.log(`lntt review: would prune ${branch} (${reason})`)
      continue
    }
    const removed: string[] = []
    if (yield* ledger.removeState(branch)) removed.push('state')
    if (yield* ledger.removeClosed(branch)) removed.push('ledger')
    yield* Console.log(`lntt review: pruned ${branch} (${reason}): ${listed(removed)}`)
  }
  if (gone === 0) yield* Console.log('lntt review: nothing to prune')
})
