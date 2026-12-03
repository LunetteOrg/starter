// The adapters of the Stdin port (../ports/stdin.ts): StdinLive over the process's stdin, Effect's
// Stdio, and StdinMemory for a spec. The stream waits for a writer that has not written yet and
// ends when it closes the pipe (a synchronous read of the descriptor would throw EAGAIN there).

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Stdio from 'effect/Stdio'
import * as Stream from 'effect/Stream'
import { Stdin, StdinUnread } from '../ports/stdin.ts'

const unread = (cause: unknown) =>
  new StdinUnread({
    message: cause instanceof Error ? cause.message : String((cause as { message?: unknown })?.message ?? cause),
  })

export const StdinLive = Layer.effect(Stdin)(
  Effect.gen(function* () {
    const stdio = yield* Stdio.Stdio
    const fs = yield* FileSystem.FileSystem
    // Node gives a directory on stdin an empty stream, which ends with no error: say what a read
    // of it says. A stdin that cannot be looked at is read as it is.
    const directory = fs.stat('/dev/stdin').pipe(
      Effect.map((info) => info.type === 'Directory'),
      Effect.orElseSucceed(() => false),
    )
    const read = Effect.gen(function* () {
      if (yield* directory) return yield* unread(new Error('EISDIR: illegal operation on a directory, read'))
      return yield* stdio.stdin.pipe(Stream.decodeText(), Stream.mkString, Effect.mapError(unread))
    })
    return Stdin.of({ read, isTerminal: stdio.stdinIsTerminal })
  }),
)

// Stdin holding `text`, or failing with `unread`; a terminal when `text` is null.
export const StdinMemory = (text: string | null, unreadable?: string) =>
  Layer.succeed(Stdin)(
    Stdin.of({
      read:
        unreadable === undefined ? Effect.succeed(text ?? '') : Effect.fail(new StdinUnread({ message: unreadable })),
      isTerminal: Effect.succeed(text === null),
    }),
  )
