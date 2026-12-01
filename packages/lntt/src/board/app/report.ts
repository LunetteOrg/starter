// How a use case of the board writes its report: one line at a time on Effect's Console, so a
// spec reads it with TestConsole.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'

// Each line of `text`, without the last newline.
export const lines = (text: string) => Effect.forEach(text.replace(/\n$/, '').split('\n'), (line) => Console.log(line))
