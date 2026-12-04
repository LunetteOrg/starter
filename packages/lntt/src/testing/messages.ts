// A mailbox in memory for the specs of the messages area: MailboxFilesAt on a file system in
// memory (the files are the mailbox's contract), the worktrees in memory, and the port's
// operations as functions, so a spec reads as the mailbox's use.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { MailboxFilesAt } from '../messages/adapters/files.ts'
import { CheckedOutMemory } from '../messages/adapters/memory.ts'
import type { Address, Started, Worktree } from '../messages/domain/rules.ts'
import { Mailbox } from '../messages/ports/mailbox.ts'
import { memoryFileSystem } from './file-system.ts'

export const GIT_DIR = '/repo/.git'
export const DIR = `${GIT_DIR}/lntt-messages`

// The mailbox in GIT_DIR on a file system in memory, the worktrees `checkout.worktrees` (null: a
// mailbox outside a git directory), this one at `checkout.here`.
export function mailboxWorld(checkout: { worktrees: Worktree[] | null; here?: string | null } = { worktrees: [] }) {
  const fs = memoryFileSystem({ dirs: [GIT_DIR, '/w/other'] })
  const layer = Layer.mergeAll(fs.layer, MailboxFilesAt(DIR).pipe(Layer.provide(fs.layer)), CheckedOutMemory(checkout))
  const names = (dir: string) =>
    [...fs.files.keys()]
      .filter((path) => path.startsWith(`${dir}/`) && !path.slice(dir.length + 1).includes('/'))
      .map((path) => path.slice(dir.length + 1))
      .sort()
  return { fs, layer, names, checkout }
}

const use =
  <Args extends unknown[], A, E>(pick: (mailbox: Mailbox['Service']) => (...args: Args) => Effect.Effect<A, E>) =>
  (...args: Args) =>
    Effect.flatMap(Mailbox, (mailbox) => pick(mailbox)(...args))

export const send = use((m) => m.send)
export const answer = use((m) => m.answer)
export const sent = use((m) => m.sent)
export const pending = use((m) => m.pending)
export const messages = use((m) => m.messages)
export const recordStarted = use((m) => m.recordStarted)
export const startedBy = use((m) => m.startedBy)

export type { Address, Started }
