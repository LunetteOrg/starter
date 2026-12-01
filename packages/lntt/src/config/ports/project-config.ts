// The project's configuration, the config area's port
// (docs/adr/lntt-architecture.md#ports-in-the-domains-terms): the one way every area reads
// `.agents/config.*`. It is found from the WorkingDir up, and read once per command and
// directory: a `set` makes the next read go to the file again. A spec
// gives ProjectConfigMemory (../adapters/memory.ts), the machine ProjectConfigFiles
// (../adapters/files.ts).

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import type { Located } from '../domain/files.ts'

// A configuration that does not parse or validate, two files where one is allowed, a key that
// is not there, a file that cannot be read: reported by its message.
export class ConfigInvalid extends Data.TaggedError('ConfigInvalid')<{ message: string }> {}

// What the plain logic (../domain/) throws, as a ConfigInvalid with its message.
export const plain = <A>(run: () => A) =>
  Effect.try({
    try: run,
    catch: (error) => new ConfigInvalid({ message: error instanceof Error ? error.message : String(error) }),
  })

// No .agents/config.* in the directory or above.
export class NoConfig extends Data.TaggedError('NoConfig')<{ message: string }> {}

// The file found, and its configuration validated against the schema.
export interface ConfigFile extends Located {
  readonly data: Record<string, unknown>
}

export class ProjectConfig extends Context.Service<
  ProjectConfig,
  {
    // The configuration: the defaults ({}) with no file, the one case a command may answer with
    // them.
    readonly data: Effect.Effect<Record<string, unknown>, ConfigInvalid>
    // The file and its configuration, for a command that needs one.
    readonly file: Effect.Effect<ConfigFile, NoConfig | ConfigInvalid>
    // The file alone, not read.
    readonly locate: Effect.Effect<Located, NoConfig | ConfigInvalid>
    // Sets a dotted key, keeping every comment in the file; a rejected value leaves the file as
    // it was.
    readonly set: (key: string, value: unknown) => Effect.Effect<void, NoConfig | ConfigInvalid>
  }
>()('@lntt/lntt/config/ProjectConfig') {}
