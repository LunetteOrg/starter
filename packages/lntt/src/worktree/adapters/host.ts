// The Host port on the tools that create worktrees (docs/adr/worktree-tooling.md): HostOrca and
// HostHerdr run their steps (./host-steps.ts) through the driver (./steps-driver.ts); HostGit is
// plain git, a workspace (the Workspace port) and its setup, with no agent started.

import * as Effect from 'effect/Effect'
import type * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import type { ChildProcessSpawner } from 'effect/process'
import { run } from '../../platform/process.ts'
import { flat } from '../domain/agent.ts'
import type { Start, Started } from '../domain/start.ts'
import { Host, StartFailed } from '../ports/host.ts'
import { Workspace } from '../ports/workspace.ts'
import { type Steps, setUp, startHerdr, startOrca } from './host-steps.ts'
import { runSteps } from './steps-driver.ts'

const failed = (error: { message: string }) => new StartFailed({ message: error.message })

// The steps of `job` on the machine: its tools through the spawner, its files through the
// FileSystem.
const stepsOn = Effect.fnUntraced(function* () {
  const context = yield* Effect.context<ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem>()
  return <A>(steps: Steps<A>) => runSteps(steps).pipe(Effect.mapError(failed), Effect.provideContext(context))
})

// The orca binary by absolute path, which every brief uses: a PATH that reaches it from one
// session does not from another. Null when the shell does not find it.
const orcaPath = Effect.fnUntraced(function* () {
  const context = yield* Effect.context<ChildProcessSpawner.ChildProcessSpawner>()
  return run('sh', ['-c', 'command -v orca']).pipe(
    Effect.map(({ out, code }) => (code === 0 && out.trim() ? out.trim() : null)),
    Effect.orElseSucceed(() => null),
    Effect.provideContext(context),
  )
})

export const HostOrca = Layer.effect(Host)(
  Effect.gen(function* () {
    const steps = yield* stepsOn()
    return Host.of({ kind: 'orca', open: (job) => steps(startOrca(job)), cli: yield* orcaPath() })
  }),
)

export const HostHerdr = Layer.effect(Host)(
  Effect.gen(function* () {
    const steps = yield* stepsOn()
    return Host.of({ kind: 'herdr', open: (job) => steps(startHerdr(job)), cli: Effect.succeed(null) })
  }),
)

// Plain git: the worktree under <main checkout>/.worktrees/ and its setup; the person starts the
// agent with the brief.
export const HostGit = Layer.effect(Host)(
  Effect.gen(function* () {
    const steps = yield* stepsOn()
    const workspace = yield* Workspace
    const open = (job: Start) =>
      Effect.gen(function* () {
        const path = `${job.root}/.worktrees/${flat(job.branch)}`
        yield* workspace.start({ branch: job.branch, base: job.base, path }).pipe(Effect.mapError(failed))
        yield* steps(setUp(path))
        const started: Started = { host: 'git', issue: job.issue, branch: job.branch, path, agent: null }
        return job.parent ? { ...started, parent: job.parent } : started
      })
    return Host.of({ kind: 'git', open, cli: Effect.succeed(null) })
  }),
)
