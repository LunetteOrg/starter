// `lntt review`: one round on the current branch, in one scope. The worktree's lock is a resource of
// that scope, and the agents are fibers of askAll inside it (./ask-agents.ts): however the round ends
// (an answer, a failure, an interrupt), the agents are released first, then the lock.

import * as Clock from 'effect/Clock'
import * as Config from 'effect/Config'
import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { branchRules } from '../../branch/domain/convention.ts'
import { isArea } from '../../check/domain/areas.ts'
import { Checks } from '../../check/ports/checks.ts'
import { projectPhase } from '../../config/domain/project.ts'
import { ProjectConfig } from '../../config/ports/project-config.ts'
import { Pids } from '../../worktree/ports/lock-files.ts'
import type { AgentQuestion } from '../domain/agent.ts'
import { lensApplies, reviewConfig } from '../domain/config.ts'
import { formatTokens, reviewCost } from '../domain/cost.ts'
import { closeRound } from '../domain/ledger.ts'
import type { ReviewOutcome } from '../domain/outcome.ts'
import { plannedAgents, planText } from '../domain/plan.ts'
import { reviewedAfter } from '../domain/round.ts'
import { type ReviewState, roundCosts, roundLimit, roundRange } from '../domain/state.ts'
import { duration, records, stateView, summary, untouchedIn } from '../domain/view.ts'
import { Agents } from '../ports/agents.ts'
import { KeepAwake } from '../ports/keep-awake.ts'
import { Ledger } from '../ports/ledger.ts'
import { PromptTexts } from '../ports/prompt-texts.ts'
import { ReviewedBranch } from '../ports/reviewed-branch.ts'
import { ReviewedTree, type TreeUnread } from '../ports/reviewed-tree.ts'
import { RoundProgress } from '../ports/round-progress.ts'
import { Subagents } from '../ports/subagents.ts'
import { askAll } from './ask-agents.ts'
import { branchUnderReview, holdWorktree, ReviewRefused, reported } from './holding.ts'
import { stopAtLimit } from './limit.ts'
import { reporting } from './reporter.ts'
import { askingWithin, roundDeadline } from './round-time.ts'
import { runRound } from './run-round.ts'
import { savedLedger, savedState, say, shownLedger } from './saved.ts'

export interface RoundOptions {
  // The base --base names; undefined, the project's.
  readonly base: string | undefined
  // Says what the round would do, and runs nothing.
  readonly plan: boolean
}

const reviewed = Effect.fnUntraced(function* (options: RoundOptions) {
  const branches = yield* ReviewedBranch
  const agents = yield* Agents
  const ledgers = yield* Ledger
  const progress = yield* RoundProgress
  if (!options.plan) {
    yield* holdWorktree('lntt review')
    yield* progress.start
  }
  const data = yield* (yield* ProjectConfig).data
  const config = yield* Effect.fromResult(reviewConfig(data))
  const dirty = yield* branches.uncommitted
  if (dirty !== '') {
    return yield* new ReviewRefused({
      message: `the working tree has uncommitted changes; the review reads commits:\n${dirty}`,
    })
  }
  const branch = yield* branchUnderReview
  const head = yield* branches.head
  // The first line of a round: which commit it reads, whatever the base or the plan say next.
  yield* say(`reviewing ${head} ${yield* branches.subject} (${branch})`)
  const root = yield* branches.root
  const state = yield* savedState(branch)
  const given = yield* branches.comparedWith(options.base)
  if (given.said !== null) yield* say(given.said)
  const base = yield* branches.forkedFrom(given.ref)
  // The commit the last round read is still in the branch, or the round reads it all again.
  const kept = state !== null && state.reviewed !== null ? yield* branches.holds(state.reviewed, head) : false
  const range = roundRange(state, branch, head, base, () => kept)
  // The attributes of the merge base: a branch that widens linguist-vendored hides nothing of its own.
  const files = yield* branches.files({ from: range.from, to: head }, base)
  // A run with nothing new to read keeps the round's number: it is not a round more.
  const pastLimit = files.length > 0 && range.round > roundLimit(state, branch, config.maxRounds)
  if (pastLimit && !options.plan) return yield* stopAtLimit(state, branch, range.round, config, branchRules(data))
  const lenses = Object.entries(config.reviewers).filter(([, lens]) => lensApplies(lens, files))
  // A lens named after an area of lntt check reads its results instead of redoing them.
  const areas = lenses.map(([name]) => name).filter(isArea)
  const plan = { config, range, head, files, lenses, areas, pastLimit }
  yield* say(planText(plan))
  const problems = yield* agents.problems(plannedAgents(plan))
  if (options.plan) {
    for (const problem of problems) yield* say(`cannot start ${problem}`)
    return 'clean' as ReviewOutcome
  }
  if (problems.length > 0) return yield* new ReviewRefused({ message: `cannot start ${problems.join('; ')}` })

  const open = state?.result.findings ?? []
  const ledger = yield* savedLedger(branch)
  yield* (yield* KeepAwake).untilExit
  // The Claude Code session that started the round, so its band shows there only.
  const session = yield* Config.String('CLAUDE_CODE_SESSION_ID').pipe(Config.withDefault(''))
  yield* progress.emit({
    type: 'round',
    pid: (yield* Pids).self,
    session: session || null,
    round: range.round,
    range: `${range.from}..${head}`,
    files: files.length,
    optionalGraceMs: config.optionalGraceMinutes * 60_000,
  })
  const checks =
    files.length === 0 ? {} : yield* (yield* Checks).lenses(areas, { root, data, base: range.from, attrs: base })
  const report = yield* reporting(yield* (yield* Subagents).open(root))
  const began = yield* Clock.currentTimeMillis
  const diff = files.length > 0 ? yield* branches.diff({ from: range.from, to: head }, base) : ''
  // The lines the whole branch wrote, from the merge base whatever range the round reads.
  const written = yield* branches.written({ from: base, to: head }, base)
  const tree = yield* ReviewedTree
  const stop = yield* roundDeadline(config.roundTimeoutMinutes)
  const ask = (questions: AgentQuestion[]) =>
    Effect.gen(function* () {
      report.phase(questions.map((q) => q.label ?? ''))
      return yield* askAll(questions, askingWithin(config, stop, report.progress)).pipe(
        Effect.provideService(Agents, agents),
      )
    })
  const result = yield* runRound<TreeUnread>(
    config,
    {
      templates: yield* (yield* PromptTexts).templates,
      base: range.from,
      head,
      files,
      diff,
      records: records(data),
      phase: projectPhase(data),
      range,
      readBrief: tree.brief,
      checks,
      closed: ledger,
      untouched: untouchedIn(written),
      cite: tree.cite,
    },
    ask,
    open,
  )
  yield* report.flush
  // The reviewers read the working tree: a commit or an edit during the round means they
  // did not all read the head the diff names.
  const moved = (yield* branches.head) !== head || (yield* branches.uncommitted) !== ''
  if (moved)
    result.failed.push({ lens: 'round', agent: 'lntt', error: `the branch moved from ${head} during the round` })
  // An empty delta keeps this branch's last round number, 1 with no state of its own: nothing new
  // was read. A round with a failure or a line left unread does not move the reviewed commit,
  // so the next one reads this range again.
  const previous = state?.reviewed ?? null
  const saved: ReviewState = {
    branch,
    round: files.length > 0 ? range.round : (state?.round ?? 1),
    reviewed: reviewedAfter(result, previous, head),
    result,
    ...(state?.allowed ? { allowed: state.allowed } : {}),
    rounds: roundCosts(state, branch, result, range.round, files.length > 0),
  }
  // A declared fix is read once a round has read files up to the head.
  const read = files.length > 0 && saved.reviewed === head
  if (state?.unread !== undefined && !read) saved.unread = state.unread
  yield* ledgers.saveState(saved)
  // Only a round that read its range whole closes anything: the next one reads it again.
  if (files.length > 0 && result.failed.length === 0 && result.partial.length === 0)
    yield* ledgers.saveClosed(branch, closeRound(ledger, result, open))
  const ended = yield* Clock.currentTimeMillis
  const tokens = result.tokens === null ? '' : `, ${formatTokens(result.tokens)}`
  yield* say(
    `round ${saved.round} done in ${duration(ended - began)}: ${result.findings.length} findings, ${result.refuted.length} refuted, ${result.failed.length} failed, ${result.partial.length} partial, ${result.skipped.length} skipped, ${result.closed.length} closed${tokens}`,
  )
  yield* say(`branch total: ${reviewCost(saved.rounds ?? []).line}`)
  const view = stateView(saved, config.maxRounds, yield* shownLedger(branch))
  // Past delivery.review.warningRounds the author ends a warning as they end a note.
  if (!result.blocking.includes('warning') && view.open.some((f) => f.severity !== 'blocker' && !f.preexisting))
    yield* say(
      `round ${saved.round} is past delivery.review.warningRounds (${config.warningRounds}): only blockers block; a warning ends by the author's word, as a note does (pnpm exec lntt review reply)`,
    )
  yield* progress.emit({
    type: 'done',
    round: saved.round,
    findings: result.findings.length,
    open: view.open.length,
    refuted: result.refuted.length,
    failed: result.failed.length,
    partial: result.partial.length,
    skipped: result.skipped.length,
    tokens: result.tokens,
    clean: view.clean,
  })
  // The summary alone: the round's whole result is in the state, read with lntt review status.
  yield* Console.log(summary(saved, view, '').join('\n'))
  return (view.clean ? 'clean' : 'open') as ReviewOutcome
})

// A --plan takes no lock and writes no progress.
export const round = (options: RoundOptions) => reported(reviewed(options), { starts: !options.plan })
