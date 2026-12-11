// ReviewedTree: the files as the reviewers read them, the brief of a lens and the line a finding
// cites. The adapters: the working tree (../adapters/reviewed-tree-fs.ts), and files in memory
// (../adapters/reviewed-tree-memory.ts).

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'
import type { Cited } from '../../check/domain/cite.ts'

// A file of the tree that cannot be read: reported by its message.
export class TreeUnread extends Data.TaggedError('TreeUnread')<{ message: string }> {}

export class ReviewedTree extends Context.Service<
  ReviewedTree,
  {
    // The text of a lens's brief, by its path in the repository.
    readonly brief: (path: string) => Effect.Effect<string, TreeUnread>
    // What a line reads, or what is missing: the file, or the line. With no line, the file alone.
    readonly cite: (anchor: string, line: number | null) => Effect.Effect<Cited, TreeUnread>
  }
>()('@lntt/lntt/review/ReviewedTree') {}
