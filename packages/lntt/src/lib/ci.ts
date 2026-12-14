// `@lntt/lntt/ci`, the library of `lntt ci`: the CI of a Lunette project, run on the local machine from the
// provider's own configuration (`lntt ci local`, `pnpm ci:local`). The command runs on Effect
// (src/ci/app/local.ts); what the library exports here is its plain logic, and the run of a plan on
// Promise (`runJobs`, `stopRunning`, `machineLoad`), which loads the Effect form when it is called.

import type { Job } from '../ci/domain/plan.ts'
import { type JobResult, KILL_AFTER_MS } from '../ci/domain/run.ts'

export { actionName, versionMatches } from '../ci/domain/actions.ts'
export { candidateConfigOf } from '../ci/domain/candidate-config.ts'
export { CircleciLoginRejected, mappingParameters, type Processor } from '../ci/domain/circleci.ts'
export { evaluateWhen } from '../ci/domain/circleci-when.ts'
export { type CiConfig, ciConfigOf, emptyConfig } from '../ci/domain/config.ts'
export type { Event, EventName, EventOptions } from '../ci/domain/event.ts'
export { evaluate, interpolate } from '../ci/domain/expressions.ts'
export { holdDeadline, type LockScope, MAX_HOLD_MINUTES } from '../ci/domain/lock.ts'
export type { Job, JobState, Local, Step } from '../ci/domain/plan.ts'
export { formatList, formatReport } from '../ci/domain/report.ts'
export { exitCode, type JobResult, timeoutText } from '../ci/domain/run.ts'

interface RunOptions {
  log: (line: string) => void
  // Where the commands' output goes: the terminal, or nowhere (tests).
  output?: 'inherit' | 'ignore'
  // Run only these job keys; the others are reported as skipped.
  only?: string[]
  onJob?: (key: string) => void
  // How long one step may run; none without it.
  timeoutMs?: number
  // When the whole run stops (ms since the epoch), and why: the running command is stopped as on
  // a timeout, and what is left is skipped with the reason.
  deadline?: { at: number; reason: string }
  // What the machine is doing when a command is stopped (default: machineLoad).
  load?: () => string | Promise<string>
  // Once aborted (an interrupt), no step or job starts, and the running command is stopped.
  signal?: AbortSignal
  // The process group of the command that starts, then null once it is gone.
  onGroup?: (group: number | null) => void
  // Between the SIGTERM to a stopped command's group and its SIGKILL (default 5 s).
  killAfterMs?: number
}

// The runs the Promise form started and has not finished: stopRunning stops them.
const running = new Set<{ stop: () => void; done: Promise<unknown> }>()

const live = async () => (await import('../ci/live.ts')).StepsLive

// The run on the machine. An abort of `signal` starts nothing more and stops the running command;
// the results still come back, the rest skipped as interrupted.
export async function runJobs(jobs: Job[], options: RunOptions): Promise<JobResult[]> {
  const [Effect, Deferred, runner, layer] = await Promise.all([
    import('effect/Effect'),
    import('effect/Deferred'),
    import('../ci/app/run-jobs.ts'),
    live(),
  ])
  const stop = Deferred.makeUnsafe<void>()
  const halt = () => void Deferred.doneUnsafe(stop, Effect.void)
  if (options.signal?.aborted) halt()
  options.signal?.addEventListener('abort', halt, { once: true })
  const { log, onJob, load, onGroup, signal: _, ...rest } = options
  const done = Effect.runPromise(
    runner
      .runJobs(jobs, {
        ...rest,
        log: (line) => Effect.sync(() => log(line)),
        ...(onJob ? { onJob: (key: string) => Effect.sync(() => onJob(key)) } : {}),
        ...(load ? { load: Effect.promise(async () => load()) } : {}),
        ...(onGroup ? { onGroup: (group: number | null) => Effect.sync(() => onGroup(group)) } : {}),
        stop,
      })
      .pipe(Effect.provide(layer)),
  )
  const entry = { stop: halt, done }
  running.add(entry)
  try {
    return await done
  } finally {
    running.delete(entry)
    options.signal?.removeEventListener('abort', halt)
  }
}

// Stops the runs `runJobs` has going (an interrupt: a detached group does not get the terminal's
// Ctrl-C), and resolves once their commands have gone, or after `capMs`. The grace before the
// SIGKILL is each run's own `killAfterMs` (runJobs' option): `killAfterMs` here is still accepted,
// for the callers written against the library before, and has no effect.
export function stopRunning({ capMs = KILL_AFTER_MS }: { killAfterMs?: number; capMs?: number } = {}): Promise<void> {
  const runs = [...running]
  for (const run of runs) run.stop()
  let cap: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    Promise.allSettled(runs.map((run) => run.done)).then(() => undefined),
    new Promise<void>((resolve) => {
      cap = setTimeout(resolve, capMs)
    }),
  ]).finally(() => clearTimeout(cap))
}

// The load average, the cores, and the containers running.
export async function machineLoad(): Promise<string> {
  const [Effect, runner, layer] = await Promise.all([import('effect/Effect'), import('../ci/app/run-jobs.ts'), live()])
  return Effect.runPromise(runner.machineLoad.pipe(Effect.provide(layer)))
}
