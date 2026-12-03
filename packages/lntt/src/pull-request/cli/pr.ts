// `lntt pr`: the pieces of a pull request body the configuration gives, on effect/cli, a driving
// adapter of the pull-request area (docs/adr/lntt-architecture.md#the-cli-and-the-library-are-driving-adapters).
// Checking a body is `lntt check body`. The handler loads its use case (../app/) and the area's
// live layers (../live.ts) with import() when it runs.
//
//   lntt pr block      the empty retrospective block      ../app/block.ts
//
// A failure is labelled `lntt pr: <message>`; src/main.ts prints it and exits 1, and a usage error
// (a CliError) exits 2.

import * as Context from 'effect/Context'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { ConfigInvalid, type ProjectConfig } from '../../config/ports/project-config.ts'

// The layers the use case runs on: by default the live ones, loaded when the handler runs; a spec
// gives its own configuration.
export const PullRequestLayer = Context.Reference<Layer.Layer<ProjectConfig>>(
  '@lntt/lntt/pull-request/cli/PullRequestLayer',
  {
    defaultValue: () =>
      // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
      Layer.unwrap(Effect.promise(() => import('../live.ts')).pipe(Effect.map((live) => live.PullRequestLive))),
  },
)

const block = Command.make('block', {}, () =>
  Effect.gen(function* () {
    const layer = yield* PullRequestLayer
    // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
    const { printBlock } = yield* Effect.promise(() => import('../app/block.ts'))
    yield* printBlock.pipe(Effect.provide(layer))
  }).pipe(Effect.mapError((error) => new ConfigInvalid({ message: `lntt pr: ${error.message}` }))),
).pipe(
  Command.withDescription(
    'the empty retrospective block of delivery.pullRequest.retrospective, for the pull request template and the retrospective skill',
  ),
)

export const pr = Command.make('pr').pipe(
  Command.withDescription('the pieces of a pull request body the configuration gives'),
  Command.withSubcommands([block]),
)
