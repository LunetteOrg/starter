// What effect/cli asks of the machine to parse a command line and print its help, for a spec of
// an area's Command over Command.runWith: none of it is reached by the commands themselves, which
// run on the memory adapters their spec gives.

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { ChildProcessSpawner } from 'effect/process'
import * as Stdio from 'effect/Stdio'
import * as Terminal from 'effect/Terminal'

export const CliTest = Layer.mergeAll(
  FileSystem.layerNoop({}),
  Path.layer,
  Stdio.layerTest({}),
  Layer.succeed(Terminal.Terminal)(
    Terminal.make({
      columns: Effect.succeed(80),
      rows: Effect.succeed(24),
      size: Effect.die('unused'),
      readInput: Effect.die('unused'),
      readLine: Effect.die('unused'),
      display: () => Effect.void,
    }),
  ),
  Layer.succeed(ChildProcessSpawner.ChildProcessSpawner)(ChildProcessSpawner.make(() => Effect.die('unused'))),
)
