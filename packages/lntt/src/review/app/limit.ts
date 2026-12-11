// The round past the limit does not start: the person decides on what the last round left, its findings
// not withdrawn and its failures. A `limit:` line the review skill watches for, the question to whom
// the branch reports to, and the summary of a round on stdout.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import type { BranchRules } from '../../branch/domain/convention.ts'
import { askAtLimit, reportsTo } from '../../messages/app/started.ts'
import type { ReviewConfig } from '../domain/config.ts'
import { roundLimitReport } from '../domain/limit.ts'
import type { ReviewOutcome } from '../domain/outcome.ts'
import type { ReviewState } from '../domain/state.ts'
import { noRoundLine, stateView, summary, withDefaults } from '../domain/view.ts'
import { RoundProgress } from '../ports/round-progress.ts'
import { say, shownLedger } from './saved.ts'

export const stopAtLimit = Effect.fnUntraced(function* (
  state: ReviewState | null,
  branch: string,
  round: number,
  config: ReviewConfig,
  rules: BranchRules,
) {
  const own = state === null ? null : withDefaults(state)
  const closed = yield* shownLedger(branch)
  const limit = roundLimitReport(own, branch, round, config, closed)
  for (const line of limit.lines) yield* say(line)
  // A branch lntt worktree start started reports to its parent as well.
  const marker = yield* reportsTo(branch, rules)
  const sent = marker ? yield* askAtLimit(marker, branch, limit.message(marker.issue)) : null
  if (sent) yield* say(sent.line)
  yield* (yield* RoundProgress).emit({
    type: 'limit',
    round,
    maxRounds: config.maxRounds,
    allowed: limit.allowed,
    open: limit.open,
    failed: limit.failed,
    ...(sent?.asked ? { asked: sent.asked } : {}),
  })
  // No own state never gets here (a first round is round 1, and maxRounds is at least 1);
  // the type allows it.
  const lines = own
    ? summary(own, stateView(own, config.maxRounds, closed), `round ${round} refused at the limit`)
    : [noRoundLine(branch, '')]
  yield* Console.log(lines.join('\n'))
  return 'limit' as ReviewOutcome
})
