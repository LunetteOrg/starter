// The messages area's ports in memory, for the specs: CheckedOut, the worktrees given and the one
// this runs in; Mailbox, its messages, answers and markers as values, each placed by the same
// rules as the files of MailboxFiles (../domain/rules.ts). The contract of the files themselves,
// written by hand as much as by lntt, is MailboxFiles' spec (./files.spec.ts).

import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import {
  type Address,
  addressed,
  answerPath,
  dirname,
  join,
  type Message,
  messageDirectory,
  messageId,
  messageName,
  type Started,
  stamp,
  type Worktree,
} from '../domain/rules.ts'
import { CheckedOut } from '../ports/checked-out.ts'
import { Mailbox, MailboxFailed, type MarkerFile } from '../ports/mailbox.ts'

// `worktrees` null: a mailbox outside a git directory, which cannot tell who is alive.
export const CheckedOutMemory = (state: { worktrees: Worktree[] | null; here?: string | null }) =>
  Layer.succeed(CheckedOut)(
    CheckedOut.of({
      worktrees: (gitDir) =>
        Effect.suspend(() =>
          state.worktrees === null
            ? Effect.fail(
                new MailboxFailed({
                  message: `cannot list the worktrees of ${gitDir}: the mailbox must be in a git common directory`,
                }),
              )
            : Effect.succeed([...state.worktrees]),
        ),
      here: Effect.sync(() => state.here ?? null),
    }),
  )

// A mailbox's state: the messages by path, the answers (as written) by the message's path, and the
// markers by branch, each with when it was written (null when that cannot be told). A spec reads
// it after the run.
export interface MailboxState {
  messages: Map<string, Message>
  answers: Map<string, string>
  markers: Map<string, { marker: Started | null; at: number | null }>
}

export const mailboxState = (): MailboxState => ({ messages: new Map(), answers: new Map(), markers: new Map() })

const plain = <A>(run: () => A) =>
  Effect.try({ try: run, catch: (error) => new MailboxFailed({ message: (error as Error).message }) })

// The mailbox at `root` (a MailboxFailed for one that cannot be found), holding `state`.
export const MailboxMemory = (root: string | MailboxFailed, state: MailboxState = mailboxState()) => {
  const at = typeof root === 'string' ? Effect.succeed(root) : Effect.fail(root)
  const only = (raw: string) =>
    Effect.gen(function* () {
      const id = messageName(raw)
      const found = [...state.messages.values()].filter((message) => id !== null && message.id === id)
      if (found.length === 0) return yield* new MailboxFailed({ message: `no message ${raw} in ${yield* at}` })
      if (found.length > 1) {
        const paths = found.map((message) => message.path).join(', ')
        return yield* new MailboxFailed({ message: `${raw} names more than one message: ${paths}` })
      }
      return found[0] as Message
    })
  const messages = (role: string, address: Address = {}) =>
    Effect.gen(function* () {
      const place = yield* at
      const directory = yield* plain(() => messageDirectory(place, role, address))
      return [...state.messages.values()]
        .filter((message) => dirname(message.path) === directory)
        .sort((a, b) => a.id.localeCompare(b.id))
    })
  return Layer.succeed(Mailbox)(
    Mailbox.of({
      root: at,
      send: (to, question, options = {}) =>
        Effect.gen(function* () {
          const place = yield* at
          const where = yield* plain(() => addressed(place, to, question, options))
          const when = stamp(new Date(yield* Clock.currentTimeMillis))
          for (let attempt = 1; ; attempt += 1) {
            const id = messageId(when, where.topic, attempt)
            const path = join(where.directory, `${id}.md`)
            if (state.messages.has(path)) continue
            const message = { id, topic: where.topic, to: where.to, path, question: where.text } satisfies Message
            state.messages.set(path, message)
            return message
          }
        }),
      answer: (id, text) =>
        Effect.gen(function* () {
          const body = text.trim()
          if (body === '') return yield* new MailboxFailed({ message: 'the answer is empty' })
          const message = yield* only(id)
          if (state.answers.has(message.path)) {
            return yield* new MailboxFailed({ message: `${id} is already answered` })
          }
          state.answers.set(message.path, `${body}\n`)
          return answerPath(message)
        }),
      sent: only,
      answerTo: (message) => Effect.sync(() => state.answers.get(message.path) ?? null),
      messages,
      pending: (role, address) =>
        Effect.map(messages(role, address), (found) => found.filter((message) => !state.answers.has(message.path))),
      recordStarted: (marker) =>
        Effect.gen(function* () {
          yield* at
          state.markers.set(marker.branch, { marker, at: yield* Clock.currentTimeMillis })
        }),
      forgetStarted: (branch) => Effect.map(at, () => void state.markers.delete(branch)),
      startedBy: (branch) => Effect.map(at, () => state.markers.get(branch)?.marker ?? null),
      markers: Effect.map(at, () =>
        [...state.markers].map(([branch, { marker, at: when }]) => ({ branch, marker, at: when }) satisfies MarkerFile),
      ),
    }),
  )
}
