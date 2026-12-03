// CheckedOut: the worktrees of the repository, for who is alive (../app/started.ts). The adapters
// are ../adapters/git.ts (CheckedOutGit) and ../adapters/memory.ts (CheckedOutMemory).

import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'
import type { Worktree } from '../domain/rules.ts'
import type { MailboxFailed } from './mailbox.ts'

export class CheckedOut extends Context.Service<
  CheckedOut,
  {
    // The worktrees of the repository whose git directory is `gitDir` that exist on disk: one whose
    // folder was deleted is still listed by git until it is pruned, and it is not a live one.
    readonly worktrees: (gitDir: string) => Effect.Effect<Worktree[], MailboxFailed>
    // The folder of the worktree this runs in, null outside one.
    readonly here: Effect.Effect<string | null>
  }
>()('@lntt/lntt/messages/CheckedOut') {}
