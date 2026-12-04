// Workspace: where the work on an issue happens, in the worktree area's terms
// (docs/adr/lntt-architecture.md#ports-in-the-domains-terms): a git worktree, a clone, a Jujutsu
// workspace. The use cases (../app/) never name the technology. The adapters are
// ../adapters/workspace-git.ts (WorkspaceGitWorktree) and ../adapters/memory.ts (WorkspaceMemory,
// for the specs).

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'

// An expected failure of the worktree area's commands: a workspace that cannot be read, slots that
// cannot be kept, a port out of range. Said by its message, exit 1.
export class WorkspaceFailed extends Data.TaggedError('WorkspaceFailed')<{ message: string }> {}

export class Workspace extends Context.Service<
  Workspace,
  {
    // The slot of the workspace in the WorkingDir (../domain/slots.ts): 0 for the main checkout,
    // stable from 1 for every other one while it exists.
    readonly slot: Effect.Effect<number, WorkspaceFailed>
  }
>()('@lntt/lntt/worktree/Workspace') {}
