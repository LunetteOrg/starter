// `lntt board`: the board's command on effect/cli, a driving adapter of the board
// (docs/adr/lntt-architecture.md#the-cli-and-the-library-are-driving-adapters). It declares the
// subcommands, their flags and help; each handler loads its use case (../app/) and the board's
// live layers (../live.ts) with import() when it runs, so src/main.ts loads this declaration, the
// port and the domain it names, and none of the use cases or adapters for another command.
//
//   lntt board sync [--apply | --check]   ../app/sync.ts
//   lntt board ready [--apply]            ../app/ready.ts
//
// A failure of the board is labelled with the command (`lntt board sync: ...`); src/main.ts
// prints it and exits 1, and a usage error (a CliError) exits 2.

import * as Context from 'effect/Context'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { ProjectConfig } from '../../config/ports/project-config.ts'
import { BoardFailed, type BoardStore } from '../ports/board-store.ts'

// The layers the board's use cases run on: by default the live ones, loaded when a handler runs;
// a spec gives BoardStoreMemory and a configuration of its own.
export const BoardLayer = Context.Reference<Layer.Layer<BoardStore | ProjectConfig>>(
  '@lntt/lntt/board/cli/BoardLayer',
  {
    defaultValue: () =>
      // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
      Layer.unwrap(Effect.promise(() => import('../live.ts')).pipe(Effect.map((live) => live.BoardLive))),
  },
)

// A use case, loaded by `load`, run on BoardLayer; its failure labelled with the command.
const runUseCase = <A>(
  name: string,
  load: () => Promise<A>,
  program: (module: A) => Effect.Effect<void, BoardFailed, BoardStore | ProjectConfig>,
) =>
  Effect.gen(function* () {
    const layer = yield* BoardLayer
    const module = yield* Effect.promise(load)
    yield* program(module).pipe(Effect.provide(layer))
  }).pipe(Effect.mapError((error) => new BoardFailed({ message: `lntt board ${name}: ${error.message}` })))

const apply = Flag.Boolean('apply').pipe(
  Flag.withDescription('make the changes (default: a dry run)'),
  Flag.withDefault(false),
)

const sync = Command.make(
  'sync',
  {
    apply,
    check: Flag.Boolean('check').pipe(
      Flag.withDescription('exit 1 when the board differs from the configuration, for a hook or a scheduled job'),
      Flag.withDefault(false),
    ),
  },
  ({ apply, check }) =>
    runUseCase(
      'sync',
      // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
      () => import('../app/sync.ts'),
      ({ syncBoard }) => syncBoard(apply ? 'apply' : check ? 'check' : 'dry run'),
    ),
).pipe(
  Command.validate(({ apply, check }) =>
    apply && check
      ? Effect.fail(new CliError.ValidationError({ message: '--apply and --check do not go together' }))
      : Effect.void,
  ),
  Command.withDescription(
    "bring the GitHub Project and the organization's issue types to the board section: missing fields, options and types added, colors, descriptions and views set, case-only renames made; what the API cannot do or is risky is listed for the UI, with the steps",
  ),
)

const ready = Command.make('ready', { apply }, ({ apply }) =>
  runUseCase(
    'ready',
    // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
    () => import('../app/ready.ts'),
    ({ assessReady }) => assessReady(apply),
  ),
).pipe(
  Command.withDescription(
    "list the issues of this repository at the board's first status, Ready-eligible or with what is missing; --apply moves the eligible ones to board.fields.status.ready",
  ),
)

export const board = Command.make('board').pipe(
  Command.withDescription('the GitHub Project brought to the board section, and the Ready check'),
  Command.withSubcommands([sync, ready]),
)
