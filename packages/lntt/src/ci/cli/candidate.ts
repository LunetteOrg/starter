// `lntt ci candidate`: the candidate's automation, on effect/cli, a driving adapter of the ci area
// (docs/adr/lntt-architecture.md#the-cli-and-the-library-are-driving-adapters). The handler loads
// its use case (../app/candidate.ts) and the area's live layers (../live.ts) with import() when it
// runs.
//
//   lntt ci candidate [--pr <n>] [--event <action>] [--head-ref <ref>] [--labels a,b] [--merged]
//                     [--dry-run]
//   lntt ci candidate --follow [--dry-run]
//   lntt ci candidate --guard [--pr <n>]
//
// In Actions it reads the event (GITHUB_EVENT_PATH): a pull_request event, or a push to the base.
// From a terminal, --pr reads the pull request with gh and does what the workflow would do on its
// event, without following the base. Without --dry-run, --follow pushes the candidate right away
// from this clone (a force push with a lease on the rebase path): run it with --dry-run first.
// --dry-run prints every write and push instead of making it; the fetch, merge and rebase still run
// on the local clone. Exit 1 when the automation fails or the guard says no, 2 for a usage error.

import * as Context from 'effect/Context'
import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import type { ReadyBoard } from '../../board/ports/ready-board.ts'
import type { ProjectConfig } from '../../config/ports/project-config.ts'
import { CiUsage } from '../domain/usage.ts'
import type { CandidateBoard } from '../ports/candidate-board.ts'
import type { CandidateRepository } from '../ports/candidate-repository.ts'
import type { History } from '../ports/history.ts'
import type { Trigger } from '../ports/trigger.ts'
import { CiRed, ciOutcome } from './outcome.ts'

export type CandidatePorts = CandidateRepository | CandidateBoard | ReadyBoard | History | Trigger | ProjectConfig

// The layers the automation is on: by default the live ones, loaded when the handler runs, which a
// dry run makes print their writes; a spec gives the memory adapters.
export const CandidateLayer = Context.Reference<(options: { dryRun: boolean }) => Layer.Layer<CandidatePorts>>(
  '@lntt/lntt/ci/cli/CandidateLayer',
  {
    defaultValue: () => (options) =>
      // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
      Layer.unwrap(Effect.promise(() => import('../live.ts')).pipe(Effect.map((live) => live.CandidateLive(options)))),
  },
)

const on = (name: string, description: string) =>
  Flag.Boolean(name).pipe(Flag.withoutNegation, Flag.withDescription(description), Flag.withDefault(false))

const text = (name: string, description: string) =>
  Flag.String(name).pipe(Flag.withDescription(description), Flag.optional)

// The flags that --follow and --guard do not take, in the order they are looked for.
const refused = (given: ReadonlyArray<readonly [string, boolean]>, mode: string, why: string) => {
  const flag = given.find(([, set]) => set)?.[0]
  return flag === undefined ? Effect.void : ciOutcome(new CiUsage({ message: `--${mode} takes no --${flag}: ${why}` }))
}

export const candidate = Command.make(
  'candidate',
  {
    pr: text('pr', 'the pull request to handle, read with gh: its event is opened, or closed once merged'),
    event: text('event', 'the action to handle instead: opened, ready_for_review, closed'),
    headRef: text('head-ref', "the head branch instead of the pull request's, to try a case"),
    labels: text('labels', "the labels instead of the pull request's, separated by commas"),
    merged: on('merged', 'take the pull request as merged'),
    follow: on('follow', 'what a push to the base does: the open candidate follows the base, and is pushed'),
    guard: on('guard', 'only check that a pull request into the base belongs there'),
    dryRun: on('dry-run', 'print every write and push instead of making it'),
  },
  ({ pr, event, headRef, labels, merged, follow, guard, dryRun }) =>
    Effect.gen(function* () {
      const pullRequestFlags = [
        ['event', Option.isSome(event)],
        ['head-ref', Option.isSome(headRef)],
        ['labels', Option.isSome(labels)],
        ['merged', merged],
      ] as const
      if (follow)
        yield* refused([['pr', Option.isSome(pr)], ...pullRequestFlags], 'follow', 'it handles no pull request')
      if (guard)
        yield* refused(
          [['follow', follow], ...pullRequestFlags, ['dry-run', dryRun]],
          'guard',
          'it only reads the pull request',
        )
      const layer = (yield* CandidateLayer)({ dryRun })
      // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
      const app = yield* Effect.promise(() => import('../app/candidate.ts'))
      const given = <K extends string>(key: K, value: Option.Option<string>) =>
        Option.match(value, { onNone: () => ({}), onSome: (value) => ({ [key]: value }) }) as { [P in K]?: string }
      const passes = yield* app
        .candidate({
          ...given('pr', pr),
          ...given('event', event),
          ...given('headRef', headRef),
          ...given('labels', labels),
          merged,
          follow,
          guard,
        })
        .pipe(Effect.provide(layer), Effect.catch(ciOutcome))
      if (!passes) return yield* new CiRed({ message: '' })
    }),
).pipe(
  Command.withDescription(
    "the candidate's automation: what the workflow does on an event, or on --pr and --follow from a terminal",
  ),
)
