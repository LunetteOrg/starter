// The open candidate follows the base when the base moved (../../domain/follow.ts): its commits
// replayed on the base and published while its head is still the one read, or the base joined to it
// and published plainly. A conflict or a refused publication leaves the candidate as it is, comments
// on its pull request what an admin does, and warns: it does not fail the run. A comment that fails
// after the candidate is updated is a warning too. Every comment is written once (followMarker,
// followedMarker). In a dry run all of it still runs on the local clone; only the publication and
// the comments are printed.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { shortSha, workflowLine } from '../../domain/automation-line.ts'
import {
  type FollowFacts,
  type FollowResult,
  followConflictComment,
  followDecision,
  followedComment,
  followedMarker,
  followedPrComment,
  followMarker,
  followRefusedComment,
} from '../../domain/follow.ts'
import { CandidateRepository } from '../../ports/candidate-repository.ts'
import { History } from '../../ports/history.ts'
import { commentOnce } from './comment-once.ts'
import { openCandidate } from './open-candidate.ts'
import type { CandidateRun } from './run.ts'

export const follow = Effect.fnUntraced(function* (run: CandidateRun) {
  const { repo, config, clone } = run
  if (!clone) {
    yield* Console.log(
      `candidate: follow ${config.base}: no git client in this run, the candidate is left as it is (from a terminal, pnpm exec lntt ci candidate --follow follows it).`,
    )
    return { path: 'none', reason: 'no git client', outcome: 'no-git' } as FollowResult
  }
  const repository = yield* CandidateRepository
  const candidate = yield* openCandidate(run)
  let behindBy = 0
  let base = ''
  let prsInto: number[] = []
  if (candidate) {
    const compared = yield* repository.behind({ repo, base: config.base, head: candidate.headRefName })
    behindBy = compared.behindBy
    base = compared.base
    if (behindBy > 0) {
      prsInto = (yield* repository.openPullRequests({ repo }))
        .filter((pr) => pr.baseRef === candidate.headRefName)
        .map((pr) => pr.number)
        .sort((a, b) => a - b)
    }
  }
  const decision = followDecision(config, { candidate: candidate?.headRefName ?? null, behindBy, prsInto })
  yield* Console.log(`candidate: follow ${config.base}: ${decision.reason}`)
  if (decision.path === 'none' || !candidate) return { ...decision, outcome: 'none' } as FollowResult

  const history = yield* History
  const name = candidate.headRefName
  yield* history.bring([config.base, name])
  const published = yield* history.published(name)
  const oldHead = candidate.headRefOid ?? published
  if (published !== oldHead || !(yield* history.has(base))) {
    yield* Console.log(
      `candidate: ${name} moved between the read (${shortSha(oldHead)}) and the fetch (${shortSha(published)}): left as it is, the next run follows ${config.base}.`,
    )
    return { ...decision, outcome: 'moved-meanwhile' } as FollowResult
  }

  const facts: FollowFacts = { candidate: name, base, oldHead, path: decision.path, prsInto }
  const combined =
    decision.path === 'rebase'
      ? yield* history.replay({ head: oldHead, onto: base })
      : yield* history.join({
          head: oldHead,
          other: base,
          message: [`Merge ${config.base} into ${name}`, `${config.base} at ${base}.`],
        })
  if ('files' in combined) {
    yield* Console.log(
      `::warning title=Candidate not updated::${name}: the ${decision.path} on ${config.base} ${shortSha(base)} stops on a conflict in ${workflowLine(combined.files.join(', '))}; nothing pushed, what to do is on #${candidate.number}`,
    )
    yield* commentOnce(
      run,
      candidate.number,
      followMarker(base, oldHead),
      followConflictComment(config, facts, combined.files),
    )
    return { ...decision, outcome: 'conflict', files: combined.files } as FollowResult
  }

  const { head } = combined
  const refused = yield* history.publish({
    head,
    branch: name,
    ...(decision.path === 'rebase' ? { replacing: oldHead } : {}),
  })
  if (refused !== null) {
    yield* Console.log(
      `::warning title=Candidate not updated::${name}: the push of the ${decision.path} on ${config.base} ${shortSha(base)} was refused (${workflowLine(refused)}); what to do is on #${candidate.number}`,
    )
    yield* commentOnce(run, candidate.number, followMarker(base, oldHead), followRefusedComment(config, facts, refused))
    return { ...decision, outcome: 'refused', head } as FollowResult
  }
  yield* Console.log(
    `candidate: ${name} ${decision.path === 'rebase' ? 'rebased on' : 'merged with'} ${config.base} ${shortSha(base)}: ${shortSha(oldHead)} → ${shortSha(head)}.`,
  )
  // The candidate is updated: a comment that fails is a warning, and does not stop the
  // comments on the other pull requests.
  const tell = (number: number, body: string) =>
    commentOnce(run, number, followedMarker(head), body).pipe(
      Effect.catch((error) =>
        Console.log(
          `::warning title=Candidate updated, comment not written::${name} is at ${shortSha(head)}; the comment on #${number} failed (${workflowLine(error.message)})`,
        ),
      ),
    )
  yield* tell(candidate.number, followedComment(config, facts, head))
  if (decision.path === 'merge') {
    for (const number of prsInto) yield* tell(number, followedPrComment(config, facts, head))
  }
  return { ...decision, outcome: 'updated', head } as FollowResult
})
