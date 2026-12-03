// `lntt ask`: a question written to a role, then its answer waited for and printed; `--wait`, only
// the wait, for a message already sent. A wait sleeps on the Clock, so an interrupt ends it at once.
// It asks only for the Mailbox port.

import * as Console from 'effect/Console'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import { type Address, type Message, POLL_MS } from '../domain/rules.ts'
import { Mailbox, MailboxFailed } from '../ports/mailbox.ts'

export interface Wait {
  intervalMs: number
  timeoutMs?: number
}

// The answer's text, as written. Waits forever without a timeout: the person may be away.
export const waitForAnswer = Effect.fnUntraced(function* (message: Message, options: Partial<Wait> = {}) {
  const mailbox = yield* Mailbox
  const interval = options.intervalMs ?? POLL_MS
  for (let waited = 0; ; waited += interval) {
    const answer = yield* mailbox.answerTo(message)
    if (answer !== null) return answer
    if (options.timeoutMs !== undefined && waited >= options.timeoutMs) {
      return yield* new MailboxFailed({
        message: `no answer to ${message.id} in ${options.timeoutMs / 1000} s; the message is still at ${message.path}`,
      })
    }
    yield* Effect.sleep(Duration.millis(interval))
  }
})

// The answer, ending with one newline: Console.log adds it, so one the file ends with is taken off.
const printAnswer = (text: string) => Console.log(text.endsWith('\n') ? text.slice(0, -1) : text)

const every = (wait: Wait) => `polling every ${wait.intervalMs / 1000} s`

// Writes the question, then polls for its answer; stdout is the answer. The wait is the point of
// the command: a caller that must not block runs it in the background.
export const askQuestion = Effect.fnUntraced(function* (
  to: string,
  question: string,
  options: { topic?: string } & Address,
  wait: Wait,
) {
  const sent = yield* (yield* Mailbox).send(to, question, options)
  yield* Console.error(`lntt ask: ${sent.id} sent to ${sent.to}; waiting for the answer, ${every(wait)}`)
  yield* printAnswer(yield* waitForAnswer(sent, wait))
})

// The wait alone, for a message already sent: the one `lntt review` sends at its limit, or one
// whose wait was cut short by a timeout.
export const waitFor = Effect.fnUntraced(function* (id: string, wait: Wait) {
  const sent = yield* (yield* Mailbox).sent(id)
  yield* Console.error(`lntt ask: waiting for the answer to ${sent.id}, ${every(wait)}`)
  yield* printAnswer(yield* waitForAnswer(sent, wait))
})
