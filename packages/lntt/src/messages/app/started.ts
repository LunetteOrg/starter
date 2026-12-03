// Who a branch reports to, and who is alive: the markers `lntt worktree start` writes (started/),
// read by `lntt inbox` (who can still write to an inbox) and by `lntt review` at its limit (where
// to send what is open). It asks only for ports: Mailbox and CheckedOut.

import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import { type BranchRules, fromToolName } from '../../branch/domain/convention.ts'
import { dirname, isAlive, isLimitOf, START_GRACE_MS, type Started, type Target, writesTo } from '../domain/rules.ts'
import { CheckedOut } from '../ports/checked-out.ts'
import { Mailbox } from '../ports/mailbox.ts'

// The live children that report to `target`: the markers of started/ addressed to it whose child
// is alive (its branch checked out in a worktree that exists, under its name or the conventional
// name of the one Orca gave it, or the folder it was started in still a worktree), or that are
// younger than START_GRACE_MS by the Clock. The marker of a child that is gone is cleared here, so
// started/ lists only live children (a read that deletes). The worktrees, and the branch rules,
// are looked at only when there is a marker. `lntt inbox --wait` and `--follow` end when this is
// empty.
export const liveChildren = Effect.fnUntraced(function* <E, R>(
  target: Target,
  rules: Effect.Effect<BranchRules, E, R>,
) {
  const mailbox = yield* Mailbox
  const files = yield* mailbox.markers
  if (files.length === 0) return []
  const branchRules = yield* rules
  const worktrees = yield* (yield* CheckedOut).worktrees(dirname(yield* mailbox.root))
  const branches = new Set<string>()
  const paths = new Set<string>()
  for (const { path, branch } of worktrees) {
    paths.add(path)
    if (branch === null) continue
    branches.add(branch)
    const other = fromToolName(branch, branchRules)
    if (other !== null) branches.add(other)
  }
  const live: Started[] = []
  for (const { branch, marker, at } of files) {
    if (marker === null) continue
    if (!isAlive(marker, branches, paths)) {
      if (at === null) continue
      if ((yield* Clock.currentTimeMillis) - at >= START_GRACE_MS) {
        yield* mailbox.forgetStarted(branch)
        continue
      }
    }
    if (writesTo(marker, target)) live.push(marker)
  }
  return live
})

// Who the branch reports to, when `lntt worktree start` started it; null otherwise, and when the
// mailbox cannot be found or read. A branch still on the name Orca gave it
// (`<user>/<type>-<issue>-<slug>`, until `lntt branch rename`) has the marker of its conventional
// name; a branch the child checked out after (a stacked one) has the marker of the worktree it was
// started in.
export const reportsTo = (branch: string, rules: BranchRules) =>
  Effect.gen(function* () {
    const mailbox = yield* Mailbox
    const conventional = fromToolName(branch, rules)
    const own =
      (yield* mailbox.startedBy(branch)) ??
      (conventional !== null && conventional !== branch ? yield* mailbox.startedBy(conventional) : null)
    if (own !== null) return own
    const here = yield* (yield* CheckedOut).here
    if (here === null) return null
    return (yield* mailbox.markers).find((file) => file.marker?.worktree === here)?.marker ?? null
  }).pipe(Effect.orElseSucceed(() => null))

export type Asked = { id: string; to: string; path: string }

// What is open goes to the coordinator or the orchestrator as a message the round does not wait
// for: it holds the review lock, and `lntt review allow` must stay possible while the answer is
// awaited. A limit already sent and not yet answered is not sent again: its id is the one to wait
// on. `asked` is null when the message cannot be written, which `line` says.
export const askAtLimit = (marker: Started, branch: string, text: string) => {
  const who = marker.to === 'coordinator' ? `the coordinator ${marker.theme}` : 'the orchestrator'
  const address = {
    ...(marker.to === 'coordinator' ? { theme: marker.theme as string } : {}),
    ...(marker.issue === null ? {} : { issue: marker.issue }),
  }
  return Effect.gen(function* () {
    const mailbox = yield* Mailbox
    const inbox = yield* mailbox.pending(
      marker.to,
      marker.to === 'coordinator' ? { theme: marker.theme as string } : {},
    )
    const earlier = inbox.find((message) => isLimitOf(message, branch))
    const sent = earlier ?? (yield* mailbox.send(marker.to, text, { topic: 'review-limit', ...address }))
    return {
      asked: { id: sent.id, to: marker.to, path: sent.path } as Asked | null,
      line: `limit: ${earlier ? 'already sent' : 'sent'} ${sent.id} to ${who}; wait with: pnpm exec lntt ask --wait ${sent.id}`,
    }
  }).pipe(
    Effect.catch((error) =>
      Effect.succeed({ asked: null as Asked | null, line: `limit: could not send to ${who}: ${error.message}` }),
    ),
  )
}
