// `lntt review status --clear`: the current branch's state, closed findings and progress go once the
// branch is merged, or at once when its state cannot be read; never while a command holds the lock, and
// never the lock itself. The closed findings of a branch that is not merged stay when only an unreadable
// state goes.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import * as Result from 'effect/Result'
import { heldBy } from '../../worktree/app/lock.ts'
import { statusState } from '../domain/saved.ts'
import { listed } from '../domain/status.ts'
import { Ledger } from '../ports/ledger.ts'
import { ReviewedBranch } from '../ports/reviewed-branch.ts'
import { RoundProgress } from '../ports/round-progress.ts'
import { ReviewRefused } from './holding.ts'
import { holderName } from './status.ts'

export const clear = Effect.gen(function* () {
  const ledger = yield* Ledger
  const reviewed = yield* ReviewedBranch
  yield* ledger.ready
  const lockDir = yield* reviewed.lockDir
  const branch = yield* reviewed.checkedOut
  const holder = yield* heldBy(lockDir)
  if (holder !== null) {
    return yield* new ReviewRefused({
      message: `${holderName(holder)} is running in this worktree (pid ${holder.pid ?? 'starting'}): nothing cleared`,
    })
  }
  const saved = branch === null ? null : yield* ledger.state(branch)
  const closed = branch === null ? null : yield* ledger.closed(branch)
  if (branch === null || (saved === null && closed === null)) return yield* Console.log('lntt review: nothing to clear')
  const state = saved === null ? null : statusState(saved, branch)
  const unreadable = state !== null && Result.isFailure(state)
  const head = state !== null && Result.isSuccess(state) ? (state.success.result.head ?? null) : null
  const { merged, why } = yield* reviewed.merged(branch, head)
  if (merged !== true && !unreadable) {
    return yield* new ReviewRefused({
      message:
        merged === null
          ? `the state is ${branch}'s, the current branch, and whether it is merged cannot be told (${why}): nothing cleared`
          : `the state is ${branch}'s, the current branch, and it is not merged (${why}): nothing cleared`,
    })
  }
  const removed: string[] = []
  if (yield* ledger.removeState(branch)) removed.push('state')
  if (merged === true && (yield* ledger.removeClosed(branch))) removed.push('ledger')
  if (yield* (yield* RoundProgress).remove) removed.push('progress')
  yield* Console.log(
    `lntt review: cleared ${unreadable ? 'an unreadable state: its' : `${branch}'s`} ${listed(removed)}`,
  )
})
