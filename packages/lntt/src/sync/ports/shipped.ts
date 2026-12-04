// Shipped: what lntt's package ships to a project, in the sync area's terms: the shared skills,
// each with its SKILL.md and its folder, and the source of AGENTS.md's managed block. The adapter
// is ../adapters/files.ts (ShippedFiles, in the package's folder, PackageDir); the specs run it on
// a package in memory (src/testing/package.ts).

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'

// What `lntt sync` refuses (a skill of the project's own with a shared skill's name, a settings
// file that is not the shape Claude Code reads) or cannot do (a skill of the package with no
// frontmatter, a file that cannot be read or written): said by its message, exit 1.
export class SyncFailed extends Data.TaggedError('SyncFailed')<{ message: string }> {}

export class Shipped extends Context.Service<
  Shipped,
  {
    // The shared skills: the folders of the package's skills/ holding a SKILL.md, sorted.
    readonly skills: Effect.Effect<string[], SyncFailed>
    // A shared skill: its folder and the text of its SKILL.md.
    readonly skill: (name: string) => Effect.Effect<{ folder: string; text: string }, SyncFailed>
    // The source of AGENTS.md's managed block (agents/block.md).
    readonly agentsBlock: Effect.Effect<string, SyncFailed>
  }
>()('@lntt/lntt/sync/Shipped') {}
