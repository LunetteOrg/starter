// Mailbox: the agents' mailbox of one repository, in the messages area's terms
// (docs/adr/lntt-architecture.md#ports-in-the-domains-terms): a question is a file, its answer a
// file next to it, and who a branch reports to a marker in started/ (../domain/rules.ts says
// where each lives). It works on any host and between sessions of any agent, since a person or an
// agent may write the files by hand. The adapter is ../adapters/files.ts (MailboxFiles); the specs
// run it on a file system in memory, the files being the contract.

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'
import type { Address, Message, Started } from '../domain/rules.ts'

// What the mailbox refuses or cannot do: said by its message, exit 1.
export class MailboxFailed extends Data.TaggedError('MailboxFailed')<{ message: string }> {}

// An inbox that waits has no child left to wait for: exit 3, not 1 (an error or a timeout), not 2
// (usage).
export class NoWriters extends Data.TaggedError('NoWriters')<{ message: string }> {
  readonly exitCode = 3
}

// A file of started/: the branch it names, its marker (null when it is not the branch's own or
// cannot be read) and when it was last written (null when that cannot be told).
export interface MarkerFile {
  branch: string
  marker: Started | null
  at: number | null
}

export class Mailbox extends Context.Service<
  Mailbox,
  {
    // Where the mailbox is: <git common dir>/lntt-messages, or the directory given instead.
    readonly root: Effect.Effect<string, MailboxFailed>
    // A question written to a role, named by the time and its topic.
    readonly send: (
      to: string,
      question: string,
      options?: { topic?: string } & Address,
    ) => Effect.Effect<Message, MailboxFailed>
    // The answer written next to the message an id names: its path.
    readonly answer: (id: string, text: string) => Effect.Effect<string, MailboxFailed>
    // A message already sent, by its id.
    readonly sent: (id: string) => Effect.Effect<Message, MailboxFailed>
    // The answer's text as written, null while there is none.
    readonly answerTo: (message: Message) => Effect.Effect<string | null, MailboxFailed>
    // Every message of a role, answered or not, oldest first.
    readonly messages: (role: string, address?: Address) => Effect.Effect<Message[], MailboxFailed>
    // The messages of a role with no answer yet, oldest first.
    readonly pending: (role: string, address?: Address) => Effect.Effect<Message[], MailboxFailed>
    // Whole or not at all, replacing the marker of an earlier start of the branch.
    readonly recordStarted: (marker: Started) => Effect.Effect<void, MailboxFailed>
    readonly forgetStarted: (branch: string) => Effect.Effect<void, MailboxFailed>
    // Null for a branch with no marker, or with one that is not its own or cannot be read.
    readonly startedBy: (branch: string) => Effect.Effect<Started | null, MailboxFailed>
    // The files of started/ that name a branch.
    readonly markers: Effect.Effect<MarkerFile[], MailboxFailed>
  }
>()('@lntt/lntt/messages/Mailbox') {}
