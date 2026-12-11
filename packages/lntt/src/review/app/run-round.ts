// One round of lntt review: the lenses the diff touches, each on its agents, then the findings to
// their verifiers (docs/adr/review-agents.md). The round asks through `ask`, which its caller builds
// over askAll; a brief and a finding's line are read through `readBrief` and `cite`.

import * as Effect from 'effect/Effect'
import type { Cited } from '../../check/domain/cite.ts'
import { type HeadlessAgent as Agent, type AgentAnswer, type AgentQuestion, agentLabel } from '../domain/agent.ts'
import { lensApplies, type ReviewConfig } from '../domain/config.ts'
import {
  anchorOf,
  type Finding,
  type FoundFinding,
  mergeFindings,
  type ReviewedLens,
  SEVERITIES,
} from '../domain/finding.ts'
import { repeats } from '../domain/ledger.ts'
import { isNoFindings, parseFindings, unreadableLines } from '../domain/reviewer-reply.ts'
import type { RoundRange, RoundResult } from '../domain/round.ts'
import { type CheckedFinding, parseOutcome, type VerifierProof, verdict, verifiersFor } from '../domain/verdict.ts'
import type { PromptValues } from '../prompts/fill.ts'
import { renderReviewPrompt } from '../prompts/review.ts'
import { renderVerifyPrompt } from '../prompts/verify.ts'

// The agents a round asks, each answer in its question's place.
export type Ask<E = never> = (questions: AgentQuestion[]) => Effect.Effect<AgentAnswer[], E>

export interface RoundInput<E = never> extends PromptValues {
  range: RoundRange
  // The text of a project lens's brief, by its path in the repository.
  readBrief?: (path: string) => Effect.Effect<string, E>
  // Whether the branch left a line as the base had it (touchedLines on the diff from the
  // merge base): only there does a finding keep its pre-existing mark. Absent: nowhere.
  untouched?: (path: string, line: number) => boolean
  // What a finding's line reads (lntt check cite). Absent: no line is read.
  cite?: (path: string, line: number | null) => Effect.Effect<Cited, E>
}

function unmarked<F extends Finding>(f: F): F {
  const { preexisting: _, ...plain } = f
  return plain as F
}

function addTokens(total: number | null, answer: AgentAnswer): number | null {
  return answer.ok && answer.reply.tokens !== null ? (total ?? 0) + answer.reply.tokens : total
}

function addCost(total: number | null, answer: AgentAnswer): number | null {
  return answer.ok && answer.reply.cost !== null ? Math.round(((total ?? 0) + answer.reply.cost) * 1e6) / 1e6 : total
}

// An answer's tokens and cost in the round's sums, and its agent named where it reported none.
function account(result: RoundResult, answer: AgentAnswer, agent: Agent): void {
  result.cost = addCost(result.cost, answer)
  result.tokens = addTokens(result.tokens, answer)
  const label = agentLabel(agent)
  if (!(answer.ok && answer.reply.tokens !== null) && !result.noTokens.includes(label)) result.noTokens.push(label)
  if (!(answer.ok && answer.reply.cost !== null) && !result.noUsd.includes(label)) result.noUsd.push(label)
}

// One round: the lenses the diff touches, every agent of each at once; then every
// finding at a verified severity, each to its verifiers at once. An empty delta asks
// nobody and keeps the findings still open from the last round.
export const runRound = <E>(
  config: ReviewConfig,
  input: RoundInput<E>,
  ask: Ask<E>,
  open: CheckedFinding[] = [],
): Effect.Effect<RoundResult, E> =>
  Effect.gen(function* () {
    const round = input.files.length === 0 ? Math.max(1, input.range.round - 1) : input.range.round
    const result: RoundResult = {
      round: input.range.round,
      base: input.base,
      head: input.head,
      scope: input.range.reason,
      lenses: [],
      findings: [],
      refuted: [],
      failed: [],
      partial: [],
      skipped: [],
      closed: [],
      preexisting: [],
      // An empty delta is no round more: it blocks as the round it keeps the number of.
      blocking: round > config.warningRounds ? ['blocker'] : ['blocker', 'warning'],
      cost: null,
      tokens: null,
      noTokens: [],
      noUsd: [],
    }
    if (input.files.length === 0) {
      result.findings = open.filter((f) => f.verdict !== 'withdrawn')
      return result
    }
    const values = { ...input, scope: input.range.reason }
    const jobs: { lens: string; agent: Agent; prompt: string }[] = []
    for (const [lens, def] of Object.entries(config.reviewers)) {
      if (!lensApplies(def, input.files)) continue
      result.lenses.push(lens)
      // A lens with a brief and no way to read it is a bug of the caller, not a lens without one.
      if (def.brief && !input.readBrief) return yield* Effect.die(new Error(`${lens}: a brief and no readBrief`))
      const brief = def.brief && input.readBrief ? yield* input.readBrief(def.brief) : undefined
      const prompt = renderReviewPrompt(lens, values, brief)
      for (const agent of def.with) jobs.push({ lens, agent, prompt })
    }
    const answers = yield* ask(
      jobs.map(({ lens, agent, prompt }) => ({ agent, prompt, label: `${lens} · ${agentLabel(agent)}` })),
    )
    const reviewed: ReviewedLens[] = []
    for (const [i, answer] of answers.entries()) {
      const job = jobs[i] as (typeof jobs)[number]
      account(result, answer, job.agent)
      const failed = (error: string, reply?: string) =>
        (job.agent.optional ? result.skipped : result.failed).push({
          lens: job.lens,
          agent: agentLabel(job.agent),
          error,
          ...(reply === undefined ? {} : { reply }),
        })
      if (!answer.ok) {
        failed(answer.error)
        continue
      }
      const findings = parseFindings(answer.reply.text)
      // A reply in another shape is a review that did not happen, not a clean one. A line
      // that cannot be read does not take the readable ones with it: it is reported apart.
      if (findings.length === 0 && !isNoFindings(answer.reply.text)) {
        const lines = unreadableLines(answer.reply.text).length
        failed(
          lines > 0 ? `${lines} finding lines that cannot be read` : 'no finding line and not "no findings"',
          answer.reply.text,
        )
        continue
      }
      const lines = unreadableLines(answer.reply.text)
      // An optional agent never keeps a round from moving on: its unreadable lines are
      // reported in skipped, and its readable findings stand.
      if (lines.length > 0 && job.agent.optional)
        failed(`${lines.length} finding lines that cannot be read`, answer.reply.text)
      else if (lines.length > 0)
        result.partial.push({ lens: job.lens, agent: agentLabel(job.agent), lines, reply: answer.reply.text })
      reviewed.push({ ...job, session: answer.reply.session, findings })
    }
    // Fresh reviewers read only the delta, so a finding still open from the last round
    // would go unseen: it is carried. A blocker or a warning goes back to the verifiers and stays
    // while they cannot refute it on the new head; without verifiers it stays until withdrawn. A
    // note stays until the author ends it. A finding in the ledger is not carried: it ended there,
    // or it is open there.
    const ledger = input.closed ?? []
    const closedIds = new Set(ledger.map((c) => c.id))
    const carried = open.filter((f) => f.verdict !== 'withdrawn' && !closedIds.has(f.id)).map((f) => ({ ...f }))
    const last = Math.max(0, ...[...open, ...ledger].map((f) => Number(f.id.slice(1)) || 0))
    // A fresh finding at the anchor of one still open is the same finding: it joins it. A
    // pre-existing mark on a line the branch wrote, or on a finding with no line, is dropped:
    // the finding is reported as any other.
    const fresh = mergeFindings(reviewed, last)
      .map((f) => ({ ...f, head: input.head }))
      .map((f) =>
        !f.preexisting || (f.path !== null && f.line !== null && input.untouched?.(f.path, f.line)) ? f : unmarked(f),
      )
      .filter((f) => {
        const same = f.path !== null && carried.find((c) => c.path === f.path && c.line === f.line)
        // The same agent finding it again replaces its own entry: its new session is the one
        // a reply resumes.
        if (same) {
          same.foundBy = [...same.foundBy.filter((b) => !f.foundBy.some((n) => n.agent === b.agent)), ...f.foundBy]
          // Found again as something worse: it is that now, and no verifier has read it yet.
          if (SEVERITIES.indexOf(f.severity) < SEVERITIES.indexOf(same.severity))
            Object.assign(same, { severity: f.severity, what: f.what, action: f.action, verdict: 'unverified' })
        }
        return !same
      })
    // A finding on a line past the end of its file is refuted before any verifier is
    // asked; the others carry the line's text to them. A file that is not there may be one
    // the change deletes: its verifiers decide.
    const found: FoundFinding[] = []
    for (const f of [...carried, ...fresh]) {
      const cited = f.path === null || !input.cite ? null : yield* input.cite(f.path, f.line)
      if (cited && 'missing' in cited && cited.what === 'file') found.push(unmarked(f))
      else if (cited && 'missing' in cited) {
        const proof = `${anchorOf(f)}: ${cited.missing}`
        result.refuted.push({
          ...f,
          verdict: 'refuted',
          proofs: [{ by: 'lntt check cite', outcome: 'refuted', proof }],
        })
      } else {
        const read = cited ? { ...f, cited: cited.text } : f
        // A fresh finding that repeats a closed one on an unchanged line asks no verifier.
        const repeated = carried.some((c) => c.id === f.id) ? undefined : repeats(read, ledger)
        if (repeated) result.closed.push({ ...read, closedBy: repeated.id, closedWhat: repeated.what })
        else if (read.preexisting) result.preexisting.push(read)
        else found.push(read)
      }
    }
    const kept = found.filter((f) => carried.some((c) => c.id === f.id)).length
    const verified = (i: number): boolean => {
      const { severity } = found[i] as FoundFinding
      return (
        config.verify !== null && ((i < kept && severity !== 'note') || config.verify.severities.includes(severity))
      )
    }

    const checks: { finding: number; agent: Agent }[] = []
    found.forEach((f, i) => {
      if (config.verify && verified(i)) {
        for (const agent of verifiersFor(f, config.verify.with)) checks.push({ finding: i, agent })
      }
    })
    const verdicts =
      checks.length === 0
        ? []
        : yield* ask(
            checks.map((c) => ({
              agent: c.agent,
              prompt: renderVerifyPrompt(found[c.finding] as FoundFinding, values),
              label: `verify ${(found[c.finding] as FoundFinding).id} · ${agentLabel(c.agent)}`,
            })),
          )
    const proofs: VerifierProof[][] = found.map(() => [])
    verdicts.forEach((answer, i) => {
      const check = checks[i] as (typeof checks)[number]
      account(result, answer, check.agent)
      const by = agentLabel(check.agent)
      if (!answer.ok) {
        const failure = { lens: `verify ${(found[check.finding] as FoundFinding).id}`, agent: by, error: answer.error }
        ;(check.agent.optional ? result.skipped : result.failed).push(failure)
      }
      proofs[check.finding]?.push(
        answer.ok
          ? { by, ...parseOutcome(answer.reply.text) }
          : { by, outcome: 'undecided', proof: answer.error, failed: true },
      )
    })
    found.forEach((f, i) => {
      const mine = proofs[i] as VerifierProof[]
      const before = i < kept ? (f as CheckedFinding) : null
      const checked: CheckedFinding = {
        ...f,
        // Only the verifiers that answered decide; none answering leaves it undecided.
        verdict: verified(i)
          ? verdict(mine.filter((p) => !p.failed).map((p) => p.outcome))
          : (before?.verdict ?? 'unverified'),
        proofs: mine,
      }
      if (checked.verdict === 'refuted') result.refuted.push(checked)
      else result.findings.push(checked)
    })
    return result
  })
