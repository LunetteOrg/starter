// `lntt ci local`: the project's CI on this machine, on effect/cli, a driving adapter of the ci
// area (docs/adr/lntt-architecture.md#the-cli-and-the-library-are-driving-adapters). The handler
// loads its use case (../app/local.ts) and the area's live layers (../live.ts) with import() when it
// runs.
//
//   lntt ci local [--event pull_request|push] [--base <branch>] [--job <key>]... [--list]
//                 [--strict] [--no-lock]
//
// A red CI exits 1 and says nothing more than its report; a run that cannot start is `lntt ci:
// <message>`, exit 1; a usage error, a --job the configuration does not have included, exits 2.

import * as Context from 'effect/Context'
import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import type { ProjectConfig } from '../../config/ports/project-config.ts'
import type { CiFiles } from '../ports/ci-files.ts'
import type { CiLockFiles } from '../ports/ci-lock-files.ts'
import type { CiProcesses } from '../ports/ci-processes.ts'
import type { CircleCi } from '../ports/circleci.ts'
import type { Commands } from '../ports/commands.ts'
import type { LocalCommit } from '../ports/local-commit.ts'
import type { Machine } from '../ports/machine.ts'
import type { Signals } from '../ports/signals.ts'
import { CiRed, ciOutcome } from './outcome.ts'

export type LocalPorts =
  | LocalCommit
  | CiFiles
  | CircleCi
  | Commands
  | Machine
  | CiLockFiles
  | CiProcesses
  | Signals
  | ProjectConfig

// The layers the run is on: by default the live ones, loaded when the handler runs; a spec gives
// the memory adapters.
export const LocalLayer = Context.Reference<Layer.Layer<LocalPorts>>('@lntt/lntt/ci/cli/LocalLayer', {
  defaultValue: () =>
    // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
    Layer.unwrap(Effect.promise(() => import('../live.ts')).pipe(Effect.map((live) => live.LocalLive))),
})

const on = (name: string, description: string) =>
  Flag.Boolean(name).pipe(Flag.withoutNegation, Flag.withDescription(description), Flag.withDefault(false))

export const local = Command.make(
  'local',
  {
    event: Flag.Literals('event', ['pull_request', 'push']).pipe(
      Flag.withDescription(
        'the event the run stands in for: a pull request of the branch into --base, or a push to it',
      ),
      Flag.withDefault('pull_request'),
    ),
    base: Flag.String('base').pipe(
      Flag.withDescription("the pull request's base, or the branch pushed to (default: the project's base)"),
      Flag.optional,
    ),
    job: Flag.String('job').pipe(
      Flag.withDescription('run only this job (ci.yml/ci, circleci/test), once per job'),
      Flag.atLeast(0),
    ),
    list: on('list', 'per job, what the cloud runs and what the local run does; runs nothing'),
    strict: on('strict', 'fail when a step or job the cloud runs was not run locally'),
    noLock: on('no-lock', 'run without waiting for the ci:local lock'),
  },
  ({ event, base, job, list, strict, noLock }) =>
    Effect.gen(function* () {
      const layer = yield* LocalLayer
      // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
      const app = yield* Effect.promise(() => import('../app/local.ts'))
      const code = yield* app
        .local({
          event,
          ...Option.match(base, { onNone: () => ({}), onSome: (base) => ({ base }) }),
          ...(job.length > 0 ? { only: [...job] } : {}),
          list,
          strict,
          lock: !noLock,
        })
        .pipe(Effect.provide(layer), Effect.catch(ciOutcome))
      if (code !== 0) return yield* new CiRed({ message: '' })
    }),
).pipe(
  Command.withDescription(
    "the project's CI on this machine, from the provider's own configuration, on a clean working tree",
  ),
)
