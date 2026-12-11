// `lntt ci proved`: whether a push's tree is one a pull request's CI has already proved
// green (docs/process/ci.md#a-tree-already-proved). It answers *proved* only when every condition
// holds; anything else, an answer that did not come included, is *not proved*, and the caller runs
// the whole job. It asks only for ports: ProvedRuns, and Trigger, CandidateRepository and History
// for the push it is about.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import {
  isPreviousTip,
  isPullRequestRun,
  isSha,
  jobsProve,
  mergedPullRequests,
  type ProvedInput,
  type ProvedVerdict,
  type ProvingRun,
} from '../domain/proved.ts'
import { CandidateRepository } from '../ports/candidate-repository.ts'
import { History, HistoryFailed } from '../ports/history.ts'
import { NotProved, ProvedRuns } from '../ports/proved-runs.ts'
import { Trigger, TriggerMissing } from '../ports/trigger.ts'

const no = (reason: string) => Effect.fail(new NotProved({ message: reason }))

const treeOf = Effect.fnUntraced(function* (repo: string, sha: string) {
  const tree = yield* (yield* ProvedRuns).treeOf({ repo, sha })
  return isSha(tree) ? tree : yield* no(`no tree for ${sha}`)
})

// The first run whose jobs prove, in the order given: the jobs of the later ones are not read.
const provingRun = Effect.fnUntraced(function* (input: ProvedInput, runs: Array<ProvingRun | null>) {
  const proved = yield* ProvedRuns
  for (const run of runs.filter(isPullRequestRun))
    if (jobsProve(input, yield* proved.jobsOf({ repo: input.repo, run: run.id }))) return run
  return null
})

const prove = Effect.fnUntraced(function* (input: ProvedInput) {
  const runs = yield* ProvedRuns
  const { repo, sha, before, branch, workflow, jobs, step } = input
  if (!isSha(sha)) return yield* no(`the pushed sha is not a commit id: ${sha}`)
  if (jobs.length === 0) return yield* no('no job named: give --job')
  if (!isPreviousTip(before)) return yield* no(`no previous tip of ${branch} to compare with`)

  const merged = mergedPullRequests(yield* runs.pullRequestsOf({ repo, sha }), branch)
  const [pr, ...others] = merged
  if (pr === undefined) return yield* no(`no merged pull request into ${branch} explains ${sha}`)
  if (others.length > 0)
    return yield* no(
      `more than one merged pull request explains ${sha}: ${merged.map((p) => `#${p.number}`).join(', ')}`,
    )
  const head = pr.head?.sha
  if (!isSha(head)) return yield* no(`#${pr.number} has no head commit`)

  // The same tree as the head the pull request ran on.
  if ((yield* treeOf(repo, sha)) !== (yield* treeOf(repo, head)))
    return yield* no(`the tree of ${sha} is not the tree of #${pr.number}'s head ${head}`)

  // The pull request's run tested its merge ref, which has the head's tree when the base
  // was an ancestor of the head. The branch moves only forward, so the base at the time
  // of the run was an ancestor of the tip before the push.
  const status = yield* runs.compare({ repo, base: before, head })
  if (status !== 'ahead' && status !== 'identical')
    return yield* no(`the previous tip ${before} of ${branch} is not an ancestor of #${pr.number}'s head (${status})`)

  const proof = yield* provingRun(input, yield* runs.runsOn({ repo, workflow, sha: head }))
  if (proof === null)
    return yield* no(
      `no pull request run of ${workflow} on ${head} with ${jobs.join(', ')} green${step ? `, step ${step}` : ''}`,
    )
  return `the tree of ${sha} is #${pr.number}'s head ${head}, proved by ${proof.html_url ?? `run ${proof.id}`}`
})

// Whether the tree is proved, with the reason; any failure, a read included, is not proved.
export const provedTree = (input: ProvedInput) =>
  prove(input).pipe(
    Effect.map((reason): ProvedVerdict => ({ proved: true, reason })),
    Effect.catch(({ message }) => Effect.succeed<ProvedVerdict>({ proved: false, reason: message })),
  )

// What `lntt ci proved` was asked; what is left out is the run's own push.
export interface ProvedAsked {
  readonly jobs: string[]
  readonly step?: string
  readonly workflow?: string
  readonly sha?: string
  readonly before?: string
  readonly branch?: string
}

const checkedOut = Effect.flatMap(History, (history) => history.head).pipe(
  Effect.flatMap((head) =>
    head === null ? Effect.fail(new HistoryFailed({ message: 'no HEAD' })) : Effect.succeed(head),
  ),
)

// Whether the push's tree is proved, said in one line.
export const proved = Effect.fnUntraced(function* (asked: ProvedAsked) {
  const trigger = yield* Trigger
  const workflow = asked.workflow ?? trigger.workflow
  if (!workflow) return yield* new TriggerMissing({ message: '--workflow names the workflow file, outside Actions' })
  const repo = yield* Effect.flatMap(CandidateRepository, (repository) => repository.repository)
  const result = yield* provedTree({
    repo,
    sha: asked.sha ?? trigger.commit ?? (yield* checkedOut),
    before: asked.before ?? (yield* trigger.before),
    branch: asked.branch ?? trigger.branch ?? '',
    workflow,
    jobs: asked.jobs,
    step: asked.step,
  })
  const title = result.proved ? 'Tree already proved' : 'Full run'
  yield* Console.log(
    `${trigger.annotated ? `::notice title=${title}::` : ''}${result.proved ? 'proved' : 'not proved'}: ${result.reason}`,
  )
  return result.proved
})
