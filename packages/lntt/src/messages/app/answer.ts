// `lntt answer`: the answer written next to the message an id names; stdout is its path. It asks
// only for the Mailbox port.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { Mailbox } from '../ports/mailbox.ts'

export const writeAnswer = Effect.fnUntraced(function* (id: string, text: string) {
  yield* Console.log(yield* (yield* Mailbox).answer(id, text))
})
