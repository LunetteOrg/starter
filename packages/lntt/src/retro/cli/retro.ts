// `lntt retro`: the candidate's retrospective comment on effect/cli, a driving adapter of the retro
// area (docs/adr/lntt-architecture.md#the-cli-and-the-library-are-driving-adapters). The handler
// loads its use case (../app/) and the area's live layers (../live.ts) with import() when it runs.
//
//   lntt retro add --label <label> [--pr <n>] [--dry-run] <one sentence>    ../app/add.ts
//
// A failure is labelled `lntt retro: <message>`;
// src/main.ts prints it and exits 1, and a usage error (a CliError) exits 2.

import * as Context from 'effect/Context'
import * as Argument from 'effect/cli/Argument'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
import * as Effect from 'effect/Effect'
import type * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import type { ProjectConfig } from '../../config/ports/project-config.ts'
import { RetroFailed, type RetroThread } from '../ports/retro-thread.ts'

// The layers the use case runs on, for a dry run or not: by default the live ones, loaded when the
// handler runs; a spec gives RetroThreadMemory.
export const RetroLayer = Context.Reference<
  (options: { dryRun: boolean }) => Effect.Effect<Layer.Layer<RetroThread | ProjectConfig>>
>('@lntt/lntt/retro/cli/RetroLayer', {
  defaultValue: () => (options) =>
    // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
    Effect.promise(() => import('../live.ts')).pipe(Effect.map((live) => live.retroLive(options))),
})

const add = Command.make(
  'add',
  {
    label: Flag.String('label').pipe(Flag.withDescription('the label to add under, as configured or the start of one')),
    pr: Flag.String('pr').pipe(
      Flag.withDescription('the pull request whose retrospective comment takes it (default: the open candidate)'),
      Flag.optional,
    ),
    dryRun: Flag.Boolean('dry-run').pipe(Flag.withDescription('say the write, and make none'), Flag.withDefault(false)),
    item: Argument.String('item').pipe(Argument.withDescription('one sentence'), Argument.variadic({ min: 1 })),
  },
  ({ label, pr, dryRun, item }) =>
    Effect.gen(function* () {
      const live = yield* RetroLayer
      const layer = yield* live({ dryRun })
      // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
      const { addItem } = yield* Effect.promise(() => import('../app/add.ts'))
      yield* addItem({
        label,
        item: item.join(' '),
        dryRun,
        ...Option.match(pr, { onNone: () => ({}), onSome: (pr) => ({ pr: Number(pr) }) }),
      }).pipe(Effect.provide(layer))
    }).pipe(Effect.mapError((error) => new RetroFailed({ message: `lntt retro: ${error.message}` }))),
).pipe(
  Command.validate(({ label, pr }) => {
    if (label.trim() === '') return Effect.fail(new CliError.ValidationError({ message: 'add needs --label <label>' }))
    if (Option.isSome(pr) && !/^[1-9]\d*$/.test(pr.value)) {
      return Effect.fail(new CliError.ValidationError({ message: `--pr takes a number, not ${pr.value}` }))
    }
    return Effect.void
  }),
  Command.withDescription(
    "append the item under the label of the open candidate's retrospective comment, or of pull request --pr; creates the comment when there is none",
  ),
)

export const retro = Command.make('retro').pipe(
  Command.withDescription("the candidate's retrospective comment, written as friction is met"),
  Command.withSubcommands([add]),
)
