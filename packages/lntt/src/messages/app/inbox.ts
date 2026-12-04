// `lntt inbox`: the unanswered messages to a role, one JSON line each. With `wait`, nothing is
// printed until there is at least one, and the wait ends (exit 3) when no child reports to the role
// any more. With `follow`, those lines first, then one for each message that arrives, until no
// child reports to the role. It asks only for ports: Mailbox, CheckedOut and ProjectConfig (the
// branch rules a child's branch answers to).

import * as Clock from 'effect/Clock'
import * as Console from 'effect/Console'
import * as Data from 'effect/Data'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import { branchRules } from '../../branch/domain/convention.ts'
import { ProjectConfig } from '../../config/ports/project-config.ts'
import type { Address, Message, Target } from '../domain/rules.ts'
import { Mailbox, MailboxFailed } from '../ports/mailbox.ts'
import type { Wait } from './ask.ts'
import { liveChildren } from './started.ts'

// An inbox that waits has no child left to wait for: exit 3, not 1 (an error or a timeout), not 2
// (usage).
export class NoWriters extends Data.TaggedError('NoWriters')<{ message: string }> {
  readonly exitCode = 3
}

export interface InboxAsked extends Wait {
  role: string
  address: Address
  wait: boolean
  follow: boolean
}

// The children that can write to this inbox: the markers addressed to it. A child's inbox is
// written by whoever started it, and nothing says who is alive, so it has no target.
function writers(role: string, theme: string | undefined): Target | null {
  if (role === 'orchestrator') return { to: 'orchestrator' }
  if (role === 'coordinator') return { to: 'coordinator', ...(theme === undefined ? {} : { theme }) }
  return null
}

const line = (message: Message) =>
  JSON.stringify({
    id: message.id,
    to: message.to,
    topic: message.topic,
    path: message.path,
    question: message.question,
  })

export const readInbox = Effect.fnUntraced(function* (asked: InboxAsked) {
  const { role, address, intervalMs: interval, timeoutMs } = asked
  const mailbox = yield* Mailbox
  const target = writers(role, address.theme)
  // An invalid configuration is an error here as everywhere; a missing one gives the defaults.
  const rules = Effect.map(
    Effect.flatMap(ProjectConfig, (config) => config.data),
    branchRules,
  )
  // Whether a child that reports to this role is alive, read before the messages: one that wrote
  // and went away in between is read on the next look, never lost.
  const alive =
    target === null ? Effect.succeed(true) : Effect.map(liveChildren(target, rules), (live) => live.length > 0)
  const print = (list: Message[]) => Effect.forEach(list, (message) => Console.log(line(message)), { discard: true })
  const began = yield* Clock.currentTimeMillis
  // The sleep never runs past the deadline: a timeout shorter than the interval ends on time.
  const nap = Effect.gen(function* () {
    const left = timeoutMs === undefined ? interval : timeoutMs - ((yield* Clock.currentTimeMillis) - began)
    if (left <= 0) return false
    yield* Effect.sleep(Duration.millis(Math.min(interval, left)))
    return true
  })
  const noWriters = new NoWriters({ message: `no child reports to the ${role}` })
  const every = `polling every ${interval / 1000} s`
  if (!asked.follow) {
    let said = false
    for (;;) {
      // Listing reads and changes nothing else: only a wait looks at who is alive.
      const writing = asked.wait ? yield* alive : true
      const found = yield* mailbox.pending(role, address)
      if (found.length > 0 || !asked.wait) return yield* print(found)
      if (!writing) return yield* noWriters
      if (!said) yield* Console.error(`lntt inbox: waiting for a message to the ${role}, ${every}`)
      said = true
      if (!(yield* nap))
        return yield* new MailboxFailed({ message: `no message to the ${role} in ${(timeoutMs as number) / 1000} s` })
    }
  }
  // What is in the directory when the follow starts is not new, answered or not; the unanswered
  // ones are printed as `inbox` prints them.
  const first = yield* mailbox.messages(role, address)
  const seen = new Set(first.map((message) => message.id))
  yield* print(yield* mailbox.pending(role, address))
  yield* Console.error(`lntt inbox: following the ${role}'s mailbox, ${every}`)
  for (;;) {
    const writing = yield* alive
    const fresh = (yield* mailbox.messages(role, address)).filter((message) => !seen.has(message.id))
    for (const message of fresh) seen.add(message.id)
    yield* print(fresh)
    if (!writing) return yield* noWriters
    if (!(yield* nap))
      return yield* new MailboxFailed({
        message: `followed the ${role}'s mailbox for ${(timeoutMs as number) / 1000} s`,
      })
  }
})
