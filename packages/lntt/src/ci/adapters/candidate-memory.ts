// The ports of the candidate automation and of `lntt ci proved` in memory, for a spec
// (docs/adr/lntt-architecture.md#adapters): each starts from a given state, applies the writes to
// it, and records what it was asked.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { BoardEntry } from '../domain/board-entry.ts'
import type { HandledPullRequest, OpenPullRequest } from '../domain/candidate.ts'
import type { ProvingJob, ProvingPullRequest, ProvingRun } from '../domain/proved.ts'
import { CandidateBoard, CandidateBoardFailed, CandidateBoardRefused } from '../ports/candidate-board.ts'
import { CandidateFailed, CandidateRepository } from '../ports/candidate-repository.ts'
import { type CombinedHistory, History, HistoryFailed } from '../ports/history.ts'
import { NotProved, ProvedRuns } from '../ports/proved-runs.ts'
import { Trigger, type TriggerEvent, TriggerUnread } from '../ports/trigger.ts'

// A pull request in memory: open, from this repository, unless it says otherwise.
export interface MemoryPullRequest extends HandledPullRequest {
  closed?: boolean
  mergedAt?: string
  lastBaseChange?: OpenPullRequest['lastBaseChange']
  comments: string[]
}

export const memoryPullRequest = (pr: Partial<MemoryPullRequest> & { number: number }): MemoryPullRequest => ({
  title: `#${pr.number}`,
  body: '',
  baseRef: 'main',
  headRef: `feat/${pr.number}/x`,
  labels: [],
  merged: false,
  fromFork: false,
  comments: [],
  ...pr,
})

export interface MemoryIssue {
  number: number
  closed?: boolean
  isPr?: boolean
  comments?: string[]
}

export interface CandidateRepositoryStart {
  pullRequests?: Array<Partial<MemoryPullRequest> & { number: number }>
  issues?: MemoryIssue[]
  // The branches by name, each at its commit; `main` is always there.
  branches?: Record<string, string>
  // How many commits of the base a branch lacks: 0 for one not named.
  behind?: Record<string, number>
  // What is refused: the message of the failure of this call, named as `asked` records it.
  refuse?: (call: string) => string | undefined
  // Whether the writes are only recorded, as in a dry run: a pull request created has the number 0.
  dryRun?: boolean
}

// The repository o/r; a write is in `asked` as `<what> <number>`, and applied to the state.
// `written` has the body of each comment, by the call that wrote it.
export function CandidateRepositoryMemory(start: CandidateRepositoryStart = {}) {
  const pullRequests = (start.pullRequests ?? []).map(memoryPullRequest)
  const issues = (start.issues ?? []).map((issue) => ({ comments: [] as string[], ...issue }))
  const branches: Record<string, string> = { main: 'main-sha', ...start.branches }
  const asked: string[] = []
  const written: Record<string, string> = {}
  const call = <A>(what: string, answer: () => A) =>
    Effect.suspend(() => {
      asked.push(what)
      const message = start.refuse?.(what)
      return message === undefined ? Effect.sync(answer) : Effect.fail(new CandidateFailed({ message }))
    })
  // A call about one thing there is, or a failure as of one there is not.
  const about = <T, A>(what: string, found: T | undefined, answer: (one: T) => A) =>
    found === undefined
      ? Effect.fail(new CandidateFailed({ message: `${what}: not found` }))
      : call(what, () => answer(found))
  // A write about one thing there is; in a dry run, whatever it names, nothing changes.
  const write = <T>(what: string, found: T | undefined, apply: (one: T) => void) =>
    start.dryRun ? call(what, () => undefined) : about(what, found, apply)
  const comment = (what: string, found: { comments: string[] } | undefined, body: string) => {
    written[what] = body
    return write(what, found, (one) => void one.comments.push(body))
  }
  const open = () => pullRequests.filter((pr) => !pr.closed && !pr.merged)
  const prOf = (number: number | '<new>') => pullRequests.find((pr) => pr.number === number)
  const issueOf = (number: number) => issues.find((issue) => issue.number === number)
  const merged = (base: string) =>
    pullRequests
      .filter((pr) => pr.merged && pr.baseRef === base)
      .map(({ number, title, body, mergedAt }) => ({ number, title, body, ...(mergedAt ? { mergedAt } : {}) }))
  const layer = Layer.succeed(CandidateRepository)(
    CandidateRepository.of({
      repository: call('repository', () => 'o/r'),
      candidates: ({ base, prefix }) =>
        call('candidates', () =>
          open()
            .filter((pr) => pr.baseRef === base && pr.headRef.startsWith(prefix))
            .map((pr) => ({
              number: pr.number,
              headRefName: pr.headRef,
              body: pr.body,
              ...(branches[pr.headRef] ? { headRefOid: branches[pr.headRef] } : {}),
            })),
        ),
      branchesUnder: ({ prefix }) =>
        call('branches', () => Object.keys(branches).filter((name) => name.startsWith(prefix))),
      headsUnder: ({ prefix }) =>
        call('heads', () => pullRequests.map((pr) => pr.headRef).filter((name) => name.startsWith(prefix))),
      tipOf: ({ branch }) => about(`tip ${branch}`, branches[branch], (sha) => ({ sha, tree: `tree of ${sha}` })),
      openPullRequests: () =>
        call('open pull requests', () =>
          open().map(({ number, baseRef, headRef, author, labels, lastBaseChange }) => ({
            number,
            baseRef,
            headRef,
            labels,
            lastBaseChange: lastBaseChange ?? null,
            ...(author === undefined ? {} : { author }),
          })),
        ),
      pullRequest: ({ number }) =>
        about(`pull request ${number}`, prOf(number), ({ comments, closed, mergedAt, lastBaseChange, ...pr }) => pr),
      pullRequestsFrom: ({ head, base }) =>
        call(`pull requests from ${head}`, () =>
          open()
            .filter((pr) => pr.headRef === head && pr.baseRef === base)
            .map(({ number, body }) => ({ number, body })),
        ),
      mergedInto: ({ base }) => call(`merged into ${base}`, () => merged(base)),
      bodiesMergedInto: ({ base }) =>
        call(`bodies merged into ${base}`, () => merged(base).map(({ number, body }) => ({ number, body }))),
      behind: ({ base, head }) =>
        about(`behind ${head}`, branches[base], (sha) => ({ behindBy: start.behind?.[head] ?? 0, base: sha })),
      issue: ({ number }) =>
        about(`issue ${number}`, issueOf(number), ({ closed, isPr }) => ({
          number,
          state: closed ? 'closed' : 'open',
          isPr: isPr === true,
        })),
      issueComments: ({ number }) => about(`comments of issue ${number}`, issueOf(number), (i) => [...i.comments]),
      pullRequestComments: ({ number }) =>
        about(`comments of pull request ${number}`, prOf(number), (pr) => [...pr.comments]),

      createBranch: ({ name, from }) =>
        call(`create branch ${name}`, () => {
          if (!start.dryRun) branches[name] = `empty commit on ${from.sha}`
        }),
      createPullRequest: ({ base, head, title, body }) =>
        call(`create pull request from ${head}`, () => {
          if (start.dryRun) return 0
          const number = Math.max(0, ...pullRequests.map((pr) => pr.number), ...issues.map((i) => i.number)) + 1
          pullRequests.push(memoryPullRequest({ number, title, body, baseRef: base, headRef: head }))
          return number
        }),
      retarget: ({ number, base }) =>
        write(`retarget ${number}`, prOf(number), (pr) => {
          pr.lastBaseChange = { from: pr.baseRef, to: base }
          pr.baseRef = base
        }),
      editBody: ({ number, body }) =>
        write(`edit ${number}`, prOf(number), (pr) => {
          pr.body = body
        }),
      commentPullRequest: ({ number, body }) => comment(`comment on pull request ${number}`, prOf(number), body),
      commentIssue: ({ number, body }) => comment(`comment on issue ${number}`, issueOf(number), body),
      closeIssue: ({ number }) =>
        write(`close issue ${number}`, issueOf(number), (issue) => {
          issue.closed = true
        }),
    }),
  )
  return { pullRequests, issues, branches, asked, written, layer }
}

// The boards of the issues, by number; `refuse` names the ones the token may not write, `fail` the
// ones that cannot be read. `null` is a run without a token for them.
export function CandidateBoardMemory(
  start: { entries?: Record<number, BoardEntry[]>; refuse?: string[]; fail?: number[] } | null = {},
) {
  const moves: string[] = []
  const entries = start?.entries ?? {}
  const layer = Layer.succeed(CandidateBoard)(
    CandidateBoard.of({
      reachable: start !== null,
      entries: ({ number }) =>
        start?.fail?.includes(number)
          ? Effect.fail(new CandidateBoardFailed({ message: `the boards of #${number} cannot be read` }))
          : Effect.sync(() => entries[number] ?? []),
      move: ({ project, item, option }) =>
        Effect.suspend(() => {
          if (start?.refuse?.includes(project))
            return Effect.fail(new CandidateBoardRefused({ message: `not permitted on ${project}` }))
          moves.push(`${item} to ${option}`)
          for (const entry of Object.values(entries).flat()) if (entry.item === item) entry.current = option
          return Effect.void
        }),
    }),
  )
  return { moves, layer }
}

export interface HistoryStart {
  head?: string | null
  // The commits here, and where each branch is published once it is brought.
  commits?: string[]
  published?: Record<string, string>
  // What replaying, or joining, gives: by default a new head named after what was asked.
  combined?: CombinedHistory
  // Why a publication is refused.
  refused?: string
  // The failure of bringing the branches.
  unreachable?: string
}

export function HistoryMemory(start: HistoryStart = {}) {
  const asked: string[] = []
  const published = { ...start.published }
  const layer = Layer.succeed(History)(
    History.of({
      head: Effect.sync(() => start.head ?? null),
      bring: (branches) =>
        Effect.suspend(() => {
          asked.push(`bring ${branches.join(' ')}`)
          return start.unreachable === undefined
            ? Effect.void
            : Effect.fail(new HistoryFailed({ message: start.unreachable }))
        }),
      published: (branch) =>
        Effect.suspend(() => {
          const at = published[branch]
          return at === undefined
            ? Effect.fail(new HistoryFailed({ message: `${branch} is not published` }))
            : Effect.succeed(at)
        }),
      has: (commit) => Effect.sync(() => (start.commits ?? []).includes(commit)),
      replay: ({ head, onto }) =>
        Effect.sync(() => {
          asked.push(`replay ${head} on ${onto}`)
          return start.combined ?? { head: `${head}-on-${onto}` }
        }),
      join: ({ head, other, message }) =>
        Effect.sync(() => {
          asked.push(`join ${head} and ${other}: ${message.join(' / ')}`)
          return start.combined ?? { head: `${head}-and-${other}` }
        }),
      publish: ({ head, branch, replacing }) =>
        Effect.sync(() => {
          asked.push(`publish ${head} as ${branch}${replacing === undefined ? '' : ` replacing ${replacing}`}`)
          if (start.refused !== undefined) return start.refused
          published[branch] = head
          return null
        }),
    }),
  )
  return { asked, published, layer }
}

// What started the run: nothing but a person, unless the spec says; `unread` is the event's failure.
export const TriggerMemory = (
  start: {
    event?: TriggerEvent
    unread?: string
    before?: string
    commit?: string
    branch?: string
    workflow?: string
    annotated?: boolean
  } = {},
) =>
  Layer.succeed(Trigger)(
    Trigger.of({
      event:
        start.unread === undefined
          ? Effect.succeed(start.event ?? null)
          : Effect.fail(new TriggerUnread({ message: start.unread })),
      before: Effect.succeed(start.before ?? ''),
      commit: start.commit,
      branch: start.branch,
      workflow: start.workflow,
      annotated: start.annotated === true,
    }),
  )

export interface ProvedRunsStart {
  pullRequests?: Record<string, Array<ProvingPullRequest | null>>
  trees?: Record<string, unknown>
  // By `<base>...<head>`.
  compared?: Record<string, string>
  // By commit, and by run.
  runs?: Record<string, Array<ProvingRun | null>>
  jobs?: Record<number, Array<ProvingJob | null>>
}

// What is not given did not come: a NotProved, as an API error is.
export function ProvedRunsMemory(start: ProvedRunsStart = {}) {
  const asked: string[] = []
  const answer = <A>(what: string, value: A | undefined) =>
    Effect.suspend(() => {
      asked.push(what)
      return value === undefined ? Effect.fail(new NotProved({ message: `${what}: no answer` })) : Effect.succeed(value)
    })
  const layer = Layer.succeed(ProvedRuns)(
    ProvedRuns.of({
      pullRequestsOf: ({ sha }) => answer(`pull requests of ${sha}`, start.pullRequests?.[sha]),
      treeOf: ({ sha }) => answer(`tree of ${sha}`, start.trees?.[sha]),
      compare: ({ base, head }) => answer(`compare ${base}...${head}`, start.compared?.[`${base}...${head}`]),
      runsOn: ({ workflow, sha }) => answer(`runs of ${workflow} on ${sha}`, start.runs?.[sha]),
      jobsOf: ({ run }) => answer(`jobs of ${run}`, start.jobs?.[run]),
    }),
  )
  return { asked, layer }
}
