// What proves a push's tree, plain: the pull request that explains the push, and the green jobs of
// a run on its head (docs/process/ci.md#a-tree-already-proved).

export interface ProvedInput {
  repo: string
  // The pushed commit and the commit the branch pointed at before the push.
  sha: string
  before: string
  // The branch pushed to: the pull request must have been merged into it.
  branch: string
  // The workflow file whose pull request run proves the tree, and its jobs that must
  // all be green in that run.
  workflow: string
  jobs: string[]
  // A step every job must have run green: the marker of the level that proves (a step
  // that runs only at the full level). Without one, the green jobs prove.
  step?: string | undefined
}

export interface ProvedVerdict {
  proved: boolean
  reason: string
}

// A pull request of the pushed commit, a workflow run and a job of it, as the provider answers them.
export interface ProvingPullRequest {
  number: number
  merged_at: string | null
  base: { ref: string }
  head: { sha: string }
}

export interface ProvingRun {
  id: number
  event: string
  status: string
  conclusion: string | null
  html_url?: string
}

export interface ProvingJob {
  name: string
  conclusion: string | null
  steps?: Array<{ name: string; conclusion: string | null } | null>
}

const SHA = /^[0-9a-f]{40}$/
const NO_COMMIT = /^0{40}$/
// The events of a pull request's run: a push run on the head proves nothing about the
// merge ref a pull request tests.
const PR_EVENTS = new Set(['pull_request', 'pull_request_review'])

export const isSha = (text: unknown): text is string => typeof text === 'string' && SHA.test(text)

// Whether `before` names a commit the branch was at: a new branch has none.
export const isPreviousTip = (before: string) => SHA.test(before) && !NO_COMMIT.test(before)

// The pull requests of the pushed commit that were merged into `branch`. An element of another
// shape is none.
export const mergedPullRequests = (prs: Array<ProvingPullRequest | null>, branch: string): ProvingPullRequest[] =>
  prs.filter((pr): pr is ProvingPullRequest => pr?.merged_at != null && pr?.base?.ref === branch)

// A finished run of a pull request: the only kind whose jobs can prove.
export const isPullRequestRun = (run: ProvingRun | null): run is ProvingRun =>
  run !== null && PR_EVENTS.has(run.event) && run.status === 'completed'

// The run's jobs are all green, and each ran the marker step green.
export const jobsProve = ({ jobs: named, step }: Pick<ProvedInput, 'jobs' | 'step'>, jobs: Array<ProvingJob | null>) =>
  named.every((name) => {
    const job = jobs.find((j) => j?.name === name)
    if (job?.conclusion !== 'success') return false
    if (step === undefined) return true
    return (job.steps ?? []).some((s) => s?.name === step && s?.conclusion === 'success')
  })
