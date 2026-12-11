// What a round, a reply and allow share: they hold the worktree's lock, one at a time, and report how
// they fail to whoever watches the progress while the lock is still theirs.

import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import type * as Scope from 'effect/Scope'
import { lockWorktree } from '../../worktree/app/lock.ts'
import { ReviewedBranch } from '../ports/reviewed-branch.ts'
import { RoundProgress } from '../ports/round-progress.ts'
import { say } from './saved.ts'

// A command refused by one of its own checks: a dirty tree, a detached HEAD, an agent that cannot
// start, a finding that is not open, a branch with no round.
export class ReviewRefused extends Data.TaggedError('ReviewRefused')<{ message: string }> {}

// A command failed, and its `error:` line and event are already out.
export class ReviewFailed extends Data.TaggedError('ReviewFailed')<{ message: string }> {}

// One command at a time per worktree: a second would overwrite the state and the progress of the
// first, or change the tree it reads (src/worktree/app/lock.ts). Held until the command's scope closes.
export const holdWorktree = Effect.fnUntraced(function* (command: string) {
  yield* lockWorktree(yield* (yield* ReviewedBranch).lockDir, command)
})

// The branch HEAD names; the review keeps its rounds per branch.
export const branchUnderReview = Effect.gen(function* () {
  const branch = yield* (yield* ReviewedBranch).name
  if (branch === null)
    return yield* new ReviewRefused({
      message: 'HEAD is detached; the review keeps its rounds per branch: switch to one',
    })
  return branch
})

// The error report of a command: its `error:` line, which the review skill watches for with
// `failed`, `limit:` and `round N done`, and its progress event. `starts` is a command with a progress
// of its own: one that has not started it starts it, so the error is not read as the end of the round
// before; a refused lock means another command owns the progress.
const report = Effect.fnUntraced(function* (error: unknown, starts: boolean) {
  const progress = yield* RoundProgress
  const message = error instanceof Error ? error.message : String(error)
  yield* say(`error: ${message}`)
  const locked = error instanceof Error && (error as { _tag?: string })._tag === 'LockedError'
  if (starts && !locked && !(yield* progress.started)) yield* progress.start
  yield* progress.emit({ type: 'error', message })
  return message
})

// `command` in its scope: a failure is reported while the lock is still held, since the report writes
// the progress, and then is a ReviewFailed. A defect is reported too, and goes on to the runner.
export const reported = <A, E extends { readonly message: string }, R>(
  command: Effect.Effect<A, E, R>,
  { starts }: { starts: boolean },
): Effect.Effect<A, ReviewFailed, Exclude<R, Scope.Scope> | RoundProgress> =>
  command.pipe(
    Effect.tapDefect((defect) => report(defect, starts)),
    Effect.catch((error) =>
      Effect.flatMap(report(error, starts), (message) => Effect.fail(new ReviewFailed({ message }))),
    ),
    Effect.scoped,
  )
