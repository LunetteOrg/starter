// CheckedOut in memory, for the specs: the worktrees given, and the one this runs in. The Mailbox
// port runs in the specs as MailboxFilesAt (./files.ts) on a file system in memory: its files are
// its contract, written by hand as much as by lntt.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { Worktree } from '../domain/rules.ts'
import { CheckedOut } from '../ports/checked-out.ts'
import { MailboxFailed } from '../ports/mailbox.ts'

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
