// Approvals: the children of a theme a person approved, kept next to the mailbox they were
// approved through (docs/adr/coordinator-mode.md). The adapters are ../adapters/approvals-files.ts
// (ApprovalsFiles) and ../adapters/memory.ts (ApprovalsMemory).

import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'
import type { StartFailed } from './host.ts'

export class Approvals extends Context.Service<
  Approvals,
  {
    readonly approved: (theme: string) => Effect.Effect<Set<number>, StartFailed>
    // Adds to the theme's list, whole or not at all.
    readonly approve: (theme: string, issues: number[]) => Effect.Effect<void, StartFailed>
  }
>()('@lntt/lntt/worktree/Approvals') {}
