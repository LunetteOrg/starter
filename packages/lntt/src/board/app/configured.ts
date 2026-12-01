// What a use case of the board reads of the project's configuration, through ProjectConfig, the
// config area's port, and getValue, the config area's reading of a dotted key. Both are imported
// from config/ until #364 gives the config area its ports/ and domain/ folders; the Biome rule of
// board/app/ names that exception.

import * as Effect from 'effect/Effect'
import { ProjectConfig } from '../../config/ports/project-config.ts'
import { BoardFailed } from '../ports/board-store.ts'

// What `pick` reads of the project's configuration (the defaults with no file); one that does not
// validate, or a key `pick` finds missing, is a BoardFailed.
export const configured = <A>(pick: (data: Record<string, unknown>) => A) =>
  Effect.flatMap(ProjectConfig, (config) => config.data).pipe(
    Effect.flatMap((data) => Effect.try({ try: () => pick(data), catch: (cause) => cause })),
    Effect.mapError((cause) => new BoardFailed({ message: cause instanceof Error ? cause.message : String(cause) })),
  )
