// The configuration's commands on effect/cli, a driving adapter of the config area
// (docs/adr/lntt-architecture.md#the-cli-and-the-library-are-driving-adapters). Each is a command
// of its own under `lntt`; each handler loads its use case (../app/) and the area's live layers
// (../live.ts) with import() when it runs.
//
//   lntt path                 the configuration file in use          ../app/read.ts
//   lntt validate             exit 0 when the file holds             ../app/validate.ts
//   lntt get <key>            the value at a dotted key, plain JSON  ../app/read.ts
//   lntt set <key> <json>     set a dotted key, keeping the comments ../app/set.ts
//   lntt operator             the operator profile, merged           ../app/read.ts
//   lntt operator get <key>   one key of it
//   lntt operator sources     the files it was read from, in merge order
//
// A failure is labelled with its command (`lntt get: <message>`); src/main.ts prints it and exits 1, and a usage error
// (a CliError: a missing key, a value that is not JSON) exits 2.

import * as Context from 'effect/Context'
import * as Argument from 'effect/cli/Argument'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { OperatorProfile } from '../ports/operator-profile.ts'
import { ConfigInvalid, type NoConfig, type ProjectConfig } from '../ports/project-config.ts'

// The layers the configuration's use cases run on: by default the live ones, loaded when a
// handler runs; a spec gives its own.
export const ConfigLayer = Context.Reference<Layer.Layer<ProjectConfig | OperatorProfile>>(
  '@lntt/lntt/config/cli/ConfigLayer',
  {
    defaultValue: () =>
      // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
      Layer.unwrap(Effect.promise(() => import('../live.ts')).pipe(Effect.map((live) => live.ConfigLive))),
  },
)

// A use case, loaded by `load`, run on ConfigLayer; its failure labelled with the command.
const runUseCase = <A>(
  name: string,
  load: () => Promise<A>,
  program: (module: A) => Effect.Effect<void, NoConfig | ConfigInvalid, ProjectConfig | OperatorProfile>,
) =>
  Effect.gen(function* () {
    const layer = yield* ConfigLayer
    const module = yield* Effect.promise(load)
    yield* program(module).pipe(Effect.provide(layer))
  }).pipe(Effect.mapError((error) => new ConfigInvalid({ message: `lntt ${name}: ${error.message}` })))

// biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
const read = () => import('../app/read.ts')

const path = Command.make('path', {}, () => runUseCase('path', read, ({ printPath }) => printPath)).pipe(
  Command.withDescription('the configuration file in use'),
)

const validate = Command.make('validate', {}, () =>
  runUseCase(
    'validate',
    // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
    () => import('../app/validate.ts'),
    ({ validateConfig }) => validateConfig,
  ),
).pipe(
  Command.withDescription(
    'exit 0 when the configuration matches the schema and its references hold; a warning is said and the file stays valid',
  ),
)

const key = Argument.String('key').pipe(Argument.withDescription('a dotted key (recording.logs.adr.path)'))

const get = Command.make('get', { key }, ({ key }) =>
  runUseCase('get', read, ({ printValue }) => printValue(key)),
).pipe(Command.withDescription('the value at a dotted key, as plain JSON'))

// A value given as JSON: one that does not parse is a usage error, which says how to write a
// string.
const json = Argument.String('json').pipe(
  Argument.withDescription('the value, as JSON (a string needs quotes: \'"it"\')'),
  Argument.mapEffect((raw) =>
    Effect.try({
      try: () => JSON.parse(raw) as unknown,
      catch: () => new CliError.ValidationError({ message: `${raw} is not JSON (a string needs quotes: '"it"')` }),
    }),
  ),
)

const set = Command.make('set', { key, value: json }, ({ key, value }) =>
  runUseCase(
    'set',
    // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
    () => import('../app/set.ts'),
    ({ setValue }) => setValue(key, value),
  ),
).pipe(Command.withDescription('set a dotted key to a JSON value, keeping the comments of the file'))

const operator = Command.make('operator', {}, () =>
  runUseCase('operator', read, ({ printOperator }) => printOperator('profile')),
).pipe(
  Command.withDescription('the operator profile, merged, as plain JSON'),
  Command.withSubcommands([
    Command.make('get', { key }, ({ key }) =>
      runUseCase('operator get', read, ({ printOperator }) => printOperator({ key })),
    ).pipe(Command.withDescription('one key of the operator profile, as plain JSON')),
    Command.make('sources', {}, () =>
      runUseCase('operator sources', read, ({ printOperator }) => printOperator('sources')),
    ).pipe(Command.withDescription('the files the profile was read from, in merge order')),
  ]),
)

export const config = [path, validate, get, set, operator] as const
