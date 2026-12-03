// `lntt sync` and `lntt guide` on effect/cli, the driving adapter of the sync area
// (docs/adr/lntt-architecture.md#the-cli-and-the-library-are-driving-adapters). Each handler loads
// its use case (../app/) and the area's live layers (../live.ts) with import() when it runs.
//
//   lntt sync              ../app/sync.ts: the managed block of AGENTS.md, the stubs of the shared
//                          skills, .claude/settings.json and the synced lines of the workflows
//   lntt guide [<skill>]   ../app/guide.ts: a shared skill's guide; alone, the skills
//
// A failure is labelled with its command, exit 1.

import * as Context from 'effect/Context'
import * as Argument from 'effect/cli/Argument'
import * as Command from 'effect/cli/Command'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import type { ProjectConfig } from '../../config/ports/project-config.ts'
import { WorkingDir } from '../../ports/working-dir.ts'
import type { ProjectFiles } from '../ports/project-files.ts'
import type { Shipped } from '../ports/shipped.ts'

// What `lntt sync` or `lntt guide` could not do, labelled with the command: exit 1.
export class SyncCommandFailed extends Data.TaggedError('SyncCommandFailed')<{ message: string }> {}

// The layers the use cases run on: by default the live ones, loaded when a handler runs; a spec
// gives the memory adapters.
export const SyncLayer = Context.Reference<Layer.Layer<Shipped | ProjectFiles | ProjectConfig>>(
  '@lntt/lntt/sync/cli/SyncLayer',
  {
    defaultValue: () =>
      // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
      Layer.unwrap(Effect.promise(() => import('../live.ts')).pipe(Effect.map((live) => live.SyncLive))),
  },
)

const run = <A, E extends { readonly message: string }, R extends Shipped | ProjectFiles | ProjectConfig>(
  command: string,
  program: Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const layer = yield* SyncLayer
    return yield* program.pipe(
      Effect.mapError((error) => new SyncCommandFailed({ message: `lntt ${command}: ${error.message}` })),
      Effect.provide(layer),
    )
  })

export const sync = Command.make('sync', {}, () =>
  run(
    'sync',
    Effect.gen(function* () {
      // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
      const app = yield* Effect.promise(() => import('../app/sync.ts'))
      return yield* app.syncFromConfig(yield* WorkingDir)
    }),
  ),
).pipe(
  Command.withDescription(
    'write the managed block of AGENTS.md, the stubs of the shared skills in .agents/skills/ and .claude/skills/, the entries of .claude/settings.json and the synced lines of the workflows',
  ),
)

export const guide = Command.make(
  'guide',
  {
    skill: Argument.String('skill').pipe(
      Argument.withDescription('the shared skill whose guide to print'),
      Argument.optional,
    ),
  },
  ({ skill }) =>
    run(
      'guide',
      Effect.gen(function* () {
        // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
        const app = yield* Effect.promise(() => import('../app/guide.ts'))
        return yield* app.printGuide(Option.getOrUndefined(skill))
      }),
    ),
).pipe(Command.withDescription("a shared skill's guide, from this package; alone, the shared skills"))

export const syncCommands = [sync, guide] as const
