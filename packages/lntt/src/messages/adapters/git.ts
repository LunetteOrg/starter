// CheckedOutGit: the CheckedOut port on git (platform/git.ts) and Effect's FileSystem: the
// worktrees `git worktree list` gives that exist on disk, and the top of the one this runs in.

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import { Git } from '../../platform/git.ts'
import { worktreesOf } from '../domain/rules.ts'
import { CheckedOut } from '../ports/checked-out.ts'
import { MailboxFailed } from '../ports/mailbox.ts'

export const CheckedOutGit = Layer.effect(CheckedOut)(
  Effect.gen(function* () {
    const git = yield* Git
    const fs = yield* FileSystem.FileSystem
    return CheckedOut.of({
      worktrees: (gitDir) =>
        Effect.gen(function* () {
          const listing = yield* git.worktrees(gitDir).pipe(
            Effect.mapError(
              () =>
                new MailboxFailed({
                  message: `cannot list the worktrees of ${gitDir}: the mailbox must be in a git common directory`,
                }),
            ),
          )
          return yield* Effect.filter(worktreesOf(listing), (worktree) =>
            fs.exists(worktree.path).pipe(Effect.orElseSucceed(() => false)),
          )
        }),
      here: git.root.pipe(
        Effect.map((top) => top.trim() || null),
        Effect.orElseSucceed(() => null),
      ),
    })
  }),
)
