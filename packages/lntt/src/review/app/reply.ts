// `lntt review reply`: the author's answer to an open finding, which ends it or goes to the reviewers
// who found it.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { ProjectConfig } from '../../config/ports/project-config.ts'
import { type HeadlessAgent as Agent, agentLabel } from '../domain/agent.ts'
import { reviewConfig } from '../domain/config.ts'
import { type AuthorReply, endings, type FindingEnding, openFindings, replyTo } from '../domain/endings.ts'
import { closedEntry } from '../domain/ledger.ts'
import type { ReviewOutcome } from '../domain/outcome.ts'
import { type CheckedFinding, parseWithdrawal } from '../domain/verdict.ts'
import { withDefaults } from '../domain/view.ts'
import { FollowUpIssues } from '../ports/follow-up-issues.ts'
import { Ledger } from '../ports/ledger.ts'
import { PromptTexts } from '../ports/prompt-texts.ts'
import { ReviewedBranch } from '../ports/reviewed-branch.ts'
import { renderReplyPrompt } from '../prompts/reply.ts'
import { askAll } from './ask-agents.ts'
import { branchUnderReview, holdWorktree, ReviewRefused, reported } from './holding.ts'
import { reporting } from './reporter.ts'
import { askingWithin, roundDeadline } from './round-time.ts'
import { savedLedger, savedState } from './saved.ts'

// The issue a finding is followed up by: a number that names none is refused, and so is a pull
// request's. An answer that did not come says so, and says nothing of the issue.
const issueThere = Effect.fnUntraced(function* (issue: number) {
  const named = yield* (yield* FollowUpIssues).find(issue).pipe(
    Effect.mapError(
      ({ said }) =>
        new ReviewRefused({
          message: `GitHub could not be asked whether issue #${issue} exists${said ? ` (${said})` : ''}: nothing closed`,
        }),
    ),
  )
  if (named === 'nothing') return yield* new ReviewRefused({ message: `no issue #${issue} in this repository` })
  if (named === 'pull request')
    return yield* new ReviewRefused({ message: `#${issue} is a pull request, not an issue` })
})

// The author's reply to an open finding, of the last round or of the ledger. It ends the finding, or
// goes to the reviewers who found it (./domain/endings.ts says which).
const replied = Effect.fnUntraced(function* (id: string, given: AuthorReply) {
  const kept = yield* Ledger
  const reviewed = yield* ReviewedBranch
  const branch = yield* branchUnderReview
  const find = Effect.gen(function* () {
    const saved = yield* savedState(branch)
    const state = saved && withDefaults(saved)
    const ledger = state ? yield* savedLedger(branch) : []
    const open = state ? openFindings(state.result, ledger).find((f) => f.id === id) : undefined
    if (!state || !open) return yield* new ReviewRefused({ message: `no open finding ${id} on this branch` })
    return { state, ledger, open }
  })
  // A finding that is not there is said whoever holds the lock; what the reply writes over is read
  // again once the lock is its own.
  yield* find
  yield* holdWorktree('lntt review reply')
  const { state, ledger, open } = yield* find
  const head = yield* reviewed.head
  const next = replyTo(open, given, state.result.blocking, head)
  if ('refused' in next) return yield* new ReviewRefused({ message: next.refused })
  if ('end' in next) {
    const end: FindingEnding = next.end
    if (end.issue !== undefined) yield* issueThere(end.issue)
    // A fix in a commit no round has read keeps the branch from being clean until one does: said
    // before the finding ends, so a write cut short never leaves the branch clean.
    if (end.outcome === 'fixed' && head !== state.reviewed) yield* kept.saveState({ ...state, unread: head })
    yield* kept.saveClosed(branch, endings(ledger, open, state.round, end))
    yield* Console.log(JSON.stringify({ id, ...end }, null, 2))
    return 'clean' as ReviewOutcome
  }
  const answer = next.ask
  const finding = state.result.findings.find((f) => f.id === id) as CheckedFinding
  const config = yield* Effect.fromResult(reviewConfig(yield* (yield* ProjectConfig).data))
  const known = new Map<string, Agent>()
  for (const lens of Object.values(config.reviewers)) for (const a of lens.with) known.set(agentLabel(a), a)
  // Withdrawn only by every reviewer that found it: one that cannot be resumed (no
  // session, or no longer in the configuration) is refused, not skipped.
  const lost = finding.foundBy.filter((b) => !b.session || !known.has(b.agent))
  if (lost.length > 0) {
    return yield* new ReviewRefused({
      message: `${id}: cannot resume ${lost.map((b) => b.agent).join(', ')}; the person decides on this finding`,
    })
  }
  const finders = finding.foundBy
  if (finders.length === 0) return yield* new ReviewRefused({ message: `${id}: no reviewer to answer` })
  const report = yield* reporting()
  const texts = yield* (yield* PromptTexts).templates
  const answers = yield* askAll(
    finders.map((b) => ({
      agent: known.get(b.agent) as Agent,
      prompt: renderReplyPrompt(finding, answer, texts),
      session: b.session as string,
      label: `reply ${id} · ${b.agent}`,
    })),
    askingWithin(config, yield* roundDeadline(config.roundTimeoutMinutes), report.progress),
  )
  yield* report.flush
  const replies = answers.map((a, i) => ({
    agent: finders[i]?.agent,
    ...(a.ok ? parseWithdrawal(a.reply.text) : { withdrawn: false, reason: a.error }),
  }))
  const withdrawn = replies.every((r) => r.withdrawn)
  // Kept or withdrawn, the answer stays with the finding: lntt review status lists it.
  finding.reply = { answer, withdrawn }
  if (withdrawn) {
    finding.verdict = 'withdrawn'
    const proof = `withdrawn by its reviewers after the answer: ${answer}`
    yield* kept.saveClosed(state.branch, [
      ...ledger.filter((c) => c.id !== id),
      closedEntry(finding, state.round, 'refuted', { proof, reason: answer.trim().replace(/\s+/g, ' ') }),
    ])
  }
  yield* kept.saveState(state)
  yield* Console.log(JSON.stringify({ id, withdrawn, replies }, null, 2))
  return (withdrawn ? 'clean' : 'open') as ReviewOutcome
})

export const reply = (id: string, given: AuthorReply) => reported(replied(id, given), { starts: false })
