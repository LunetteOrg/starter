// The open candidate, which the other steps move pull requests onto: found, or created from the
// base with a draft pull request and its retrospective comment.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { openCandidateOf } from '../../../branch/domain/base.ts'
import { retroComment } from '../../../pull-request/domain/retrospective.ts'
import { shortSha, workflowLine } from '../../domain/automation-line.ts'
import {
  candidateName,
  candidateNumber,
  nextCandidateNumber,
  type OpenCandidate,
  orphanCandidate,
} from '../../domain/candidate.ts'
import { candidateBody } from '../../domain/candidate-body.ts'
import { retrospectiveComment } from '../../domain/candidate-comments.ts'
import { CandidateRepository } from '../../ports/candidate-repository.ts'
import type { CandidateRun } from './run.ts'

// The open candidates, by number.
export const openCandidates = Effect.fnUntraced(function* ({ repo, config }: CandidateRun) {
  const repository = yield* CandidateRepository
  const prs = yield* repository.candidates({ repo, base: config.base, prefix: config.prefix })
  return prs
    .filter((pr) => candidateNumber(config, pr.headRefName) !== null)
    .sort((a, b) => (candidateNumber(config, a.headRefName) ?? 0) - (candidateNumber(config, b.headRefName) ?? 0))
})

// The lowest open one, as the base reads it (src/branch/domain/base.ts).
export const openCandidate = (run: CandidateRun) =>
  Effect.map(openCandidates(run), (prs) => openCandidateOf(prs, run.config.prefix))

// Creates `<prefix><n>` from the base with a draft pull request. GitHub refuses a pull
// request between identical branches, so the branch starts with an empty commit. A
// branch an earlier run left without its pull request is reused, pull request only.
export const createCandidate = Effect.fnUntraced(function* ({ repo, config }: CandidateRun) {
  const repository = yield* CandidateRepository
  const branches = yield* repository.branchesUnder({ repo, prefix: config.prefix })
  const prHeads = yield* repository.headsUnder({ repo, prefix: config.prefix })
  const orphan = orphanCandidate(config, { branches, prHeads })
  const n = orphan
    ? (candidateNumber(config, orphan) as number)
    : nextCandidateNumber(config, [...branches, ...prHeads])
  const branch = `${config.prefix}${n}`
  const name = candidateName(config)
  if (orphan) {
    yield* Console.log(`candidate: no candidate open, ${branch} exists without a pull request: picking it up.`)
  } else {
    const tip = yield* repository.tipOf({ repo, branch: config.base })
    yield* Console.log(`candidate: no candidate open, creating ${branch} from ${config.base} @ ${shortSha(tip.sha)}.`)
    yield* repository.createBranch({ repo, name: branch, from: tip, message: `chore: open ${name} ${n}` })
  }
  const number = yield* repository.createPullRequest({
    repo,
    base: config.base,
    head: branch,
    title: `${name} ${n}`,
    body: candidateBody(config, n),
  })
  return { number, headRefName: branch, created: true } satisfies OpenCandidate
})

// The candidate's retrospective comment, written when it has none: on the candidate just
// created, and on one a run left without it (a write that failed after the pull request was
// created), so the next run repairs it. A failure is a warning, never a reason not to move the pull
// request: `lntt retro add` writes the comment too, and `lntt check body` reports it.
export const ensureRetrospective = ({ repo, config }: CandidateRun, candidate: OpenCandidate) =>
  Effect.gen(function* () {
    const repository = yield* CandidateRepository
    if (!candidate.created) {
      const comments = yield* repository.pullRequestComments({ repo, number: candidate.number })
      if (retroComment(comments.map((body) => ({ body }))) !== null) return
      yield* Console.log(`candidate: ${candidate.headRefName} has no retrospective comment: writing it.`)
    }
    // A candidate a dry run created has no number yet.
    yield* repository.commentPullRequest({
      repo,
      number: candidate.number || '<new>',
      body: retrospectiveComment(config),
    })
  }).pipe(
    Effect.catch((error) =>
      Console.log(
        `::warning title=Retrospective comment::${candidate.headRefName}: not written (${workflowLine(error.message)}); pnpm exec lntt retro add writes it`,
      ),
    ),
  )
