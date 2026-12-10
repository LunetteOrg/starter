// The event a local run of the CI stands in for.
//
// - `pull_request` (the default): the pull request of the current branch into `base`,
//   ready for review, which is what the cloud runs once a draft leaves draft.
// - `push`: a push of the current commit to `base` (the main branch: what gates a
//   release).

export type EventName = 'pull_request' | 'push'

export interface Event {
  name: EventName
  // pull_request: the base branch; push: the branch pushed to.
  base: string
  // The branch being checked.
  head: string
  sha: string
  // The ref the diff was taken against, or null when none exists locally.
  baseRef: string | null
  // Files changed against the base, for path filters; null when unknown.
  changed: string[] | null
  // owner/repo from the origin remote, when it is on GitHub.
  repository: string | null
  // The repository's default branch: origin/HEAD's, else main.
  defaultBranch: string
}

export interface EventOptions {
  // The ref to diff against, when the base was resolved; else the base's own ref in this clone.
  baseRef?: string
  // delivery.candidate.prefix: a detached HEAD at a candidate's head is that candidate.
  candidatePrefix?: string
}
