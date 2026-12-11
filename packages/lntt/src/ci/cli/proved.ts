// `lntt ci proved`: whether a push's tree is one a pull request's run already proved green, on
// effect/cli, a driving adapter of the ci area
// (docs/adr/lntt-architecture.md#the-cli-and-the-library-are-driving-adapters). The handler loads
// its use case (../app/proved.ts) and the area's live layers (../live.ts) with import() when it
// runs.
//
//   lntt ci proved --job <name>... [--step <name>] [--workflow <file>] [--sha <sha>]
//                  [--before <sha>] [--branch <name>]
//
// It only reads. Exit 0 only when the tree is proved; 1 not proved (an API error included), 2 a
// usage error: any code but 0, a crash included, is the full run.

import * as Context from 'effect/Context'
import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import type { CandidateRepository } from '../ports/candidate-repository.ts'
import type { History } from '../ports/history.ts'
import type { ProvedRuns } from '../ports/proved-runs.ts'
import type { Trigger } from '../ports/trigger.ts'
import { CiRed, ciOutcome } from './outcome.ts'

export type ProvedPorts = ProvedRuns | CandidateRepository | History | Trigger

// The layers the check is on: by default the live ones, loaded when the handler runs; a spec gives
// the memory adapters.
export const ProvedLayer = Context.Reference<Layer.Layer<ProvedPorts>>('@lntt/lntt/ci/cli/ProvedLayer', {
  defaultValue: () =>
    // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
    Layer.unwrap(Effect.promise(() => import('../live.ts')).pipe(Effect.map((live) => live.ProvedLive))),
})

const text = (name: string, description: string) =>
  Flag.String(name).pipe(Flag.withDescription(description), Flag.optional)

export const proved = Command.make(
  'proved',
  {
    job: Flag.String('job').pipe(
      Flag.withDescription('a job that must be green in the run that proves, once per job'),
      Flag.atLeast(1),
    ),
    step: text('step', 'a step that must be green in each job'),
    workflow: text('workflow', "the workflow file of the run that proves (default: this run's, in Actions)"),
    sha: text('sha', 'the pushed commit (default: GITHUB_SHA, else HEAD)'),
    before: text('before', "the branch's tip before the push (default: the push event's)"),
    branch: text('branch', 'the branch pushed to (default: GITHUB_REF_NAME)'),
  },
  ({ job, step, workflow, sha, before, branch }) =>
    Effect.gen(function* () {
      const layer = yield* ProvedLayer
      // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
      const app = yield* Effect.promise(() => import('../app/proved.ts'))
      const given = <K extends string>(key: K, value: Option.Option<string>) =>
        Option.match(value, { onNone: () => ({}), onSome: (value) => ({ [key]: value }) }) as { [P in K]?: string }
      const proves = yield* app
        .proved({
          jobs: [...job],
          ...given('step', step),
          ...given('workflow', workflow),
          ...given('sha', sha),
          ...given('before', before),
          ...given('branch', branch),
        })
        .pipe(Effect.provide(layer), Effect.catch(ciOutcome))
      if (!proves) return yield* new CiRed({ message: '' })
    }),
).pipe(Command.withDescription("whether a push's tree is one a pull request's run already proved green"))
