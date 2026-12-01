// The config area's ports in memory, for a spec. ProjectConfigMemory reads its world on each
// call, so a spec changes the configuration between two steps, and records what `set` was asked;
// OperatorProfileMemory answers a given profile.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { Format } from '../domain/files.ts'
import type { Profile } from '../domain/operator.ts'
import { OperatorProfile } from '../ports/operator-profile.ts'
import { ConfigInvalid, NoConfig, ProjectConfig } from '../ports/project-config.ts'

export interface ConfigWorld {
  // The configuration, null for no file at all.
  data: Record<string, unknown> | null
  // A configuration that does not validate: its message.
  invalid?: string | null
  // Where the file is (default /project/.agents/config.jsonc) and its format (default jsonc).
  path?: string
  format?: Format
}

const DEFAULT_PATH = '/project/.agents/config.jsonc'

// The configuration of `world`, read on each call; `set` records each key and value it is given.
export function ProjectConfigMemory(world: ConfigWorld) {
  const sets: { key: string; value: unknown }[] = []
  const located = Effect.suspend(() => {
    if (world.data === null) return Effect.fail(new NoConfig({ message: 'no .agents/config.jsonc' }))
    return Effect.succeed({ path: world.path ?? DEFAULT_PATH, format: world.format ?? ('jsonc' as Format) })
  })
  const file = Effect.flatMap(located, (found) =>
    Effect.suspend(() =>
      world.invalid
        ? Effect.fail(new ConfigInvalid({ message: world.invalid }))
        : Effect.succeed({ ...found, data: world.data ?? {} }),
    ),
  )
  const layer = Layer.succeed(ProjectConfig)(
    ProjectConfig.of({
      file,
      locate: located,
      data: Effect.map(file, (found) => found.data).pipe(Effect.catchTag('NoConfig', () => Effect.succeed({}))),
      set: (key, value) => Effect.asVoid(Effect.tap(located, () => Effect.sync(() => sets.push({ key, value })))),
    }),
  )
  return { layer, sets }
}

// The operator's profile as given, its sources included.
export const OperatorProfileMemory = (profile: Profile) =>
  Layer.succeed(OperatorProfile)(OperatorProfile.of({ read: Effect.succeed(profile) }))
