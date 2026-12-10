// `lntt ci local`: the project's CI on this machine, from the provider's own configuration. The
// event is read from git, the jobs from the workflows, the ci:local lock is taken as a resource of
// the run's scope, and the jobs run (src/ci/app/run-jobs.ts). An interrupt starts nothing more,
// stops the running step's process group and gives the lock back, with no report of a run cut short
// (docs/adr/effect-in-lntt.md#how-a-command-runs-is-interrupted-and-exits).

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { CANDIDATE_PREFIX } from '../../branch/domain/convention.ts'
import { ProjectConfig } from '../../config/ports/project-config.ts'
import { WorkingDir } from '../../ports/working-dir.ts'
import { candidateConfigOf } from '../domain/candidate-config.ts'
import { circleciJobs } from '../domain/circleci.ts'
import { ciConfigOf } from '../domain/config.ts'
import { CiFailed, CiUsage } from '../domain/errors.ts'
import type { EventName, EventOptions } from '../domain/event.ts'
import { githubJobs } from '../domain/github.ts'
import { holdDeadline } from '../domain/lock.ts'
import { formatList, formatReport } from '../domain/report.ts'
import { exitCode } from '../domain/run.ts'
import { LocalCommit } from '../ports/local-commit.ts'
import { Signals } from '../ports/signals.ts'
import { ciLock } from './lock.ts'
import { runAsks } from './read-jobs.ts'
import { runJobs } from './run-jobs.ts'

export interface LocalInput {
  event: EventName
  // --base as given.
  base?: string
  // --job, repeatable.
  only?: string[]
  list: boolean
  strict: boolean
  // false with --no-lock.
  lock: boolean
}

const say = (line: string) => Console.error(line)

// The event's base and its options: --base as given, else the one this clone resolves, as the
// remote's copy.
const resolveBase = Effect.fnUntraced(function* (event: EventName, given: string | undefined) {
  const candidate = candidateConfigOf(yield* Effect.flatMap(ProjectConfig, (config) => config.data))
  const options: EventOptions = { candidatePrefix: candidate?.prefix ?? CANDIDATE_PREFIX }
  if (given !== undefined) return [given, options] as const
  const base = yield* Effect.flatMap(LocalCommit, (commit) => commit.base(event, candidate))
  // The report names the base and the ref; only a base that may be wrong is said here.
  if (base.warning) yield* say(`lntt ci: ${base.warning}`)
  return [base.branch, { ...options, baseRef: base.ref }] as const
})

// The run, from the root of the working tree: its exit code.
const run = Effect.fnUntraced(function* (input: LocalInput, root: string) {
  const commit = yield* LocalCommit
  const config = ciConfigOf(yield* Effect.flatMap(ProjectConfig, (project) => project.data))
  const [base, options] = yield* resolveBase(input.event, input.base)
  const event = yield* commit.event(input.event, base, options)
  const jobs = [
    ...(yield* runAsks(githubJobs(root, event, config))),
    ...(yield* runAsks(circleciJobs(root, event, config))),
  ]
  const only = input.only
  for (const key of only ?? []) {
    if (!jobs.some((job) => job.key === key)) {
      return yield* new CiUsage({ message: `no job ${key} (${jobs.map((job) => job.key).join(', ')})` })
    }
  }
  if (input.list) {
    yield* Console.log(formatList(event, jobs))
    return 0
  }
  const dirty = yield* commit.uncommitted
  if (dirty !== '') {
    return yield* new CiFailed({
      message: `the working tree has uncommitted changes; ci:local checks the commit about to be pushed:\n${dirty}`,
    })
  }
  const lock = input.lock ? yield* ciLock({ scope: config.lock, worktree: root, log: say }) : null
  const results = yield* runJobs(jobs, {
    log: (line) => Console.log(line),
    ...(only ? { only } : {}),
    timeoutMs: config.timeoutMinutes * 60_000,
    ...(lock ? { deadline: holdDeadline(lock.owner), onGroup: lock.setGroup } : {}),
  })
  yield* Console.log(formatReport(event, results, { strict: input.strict }))
  return exitCode(results, { strict: input.strict })
}, Effect.scoped)

// The run from wherever it is started: the configuration and the steps are those of the working
// tree's root.
export const local = (input: LocalInput) =>
  Effect.gen(function* () {
    const root = yield* Effect.flatMap(LocalCommit, (commit) => commit.root)
    return yield* run(input, root).pipe(Effect.provideService(WorkingDir, root))
  }).pipe((effect) => Effect.flatMap(Signals, (signals) => signals.stopping(effect)))
