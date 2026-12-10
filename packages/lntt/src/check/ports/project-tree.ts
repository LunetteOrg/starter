// ProjectTree: the project's files, as the areas of lntt check read them, by their path from the
// project's root. The adapters are ../adapters/files.ts (ProjectTreeFiles, listed by git and read
// from the file system) and ../adapters/memory.ts (ProjectTreeMemory).

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'
import type { Tree } from '../domain/tree.ts'

// A check that cannot run at all (the project is not a git repository, git is missing, a file or a
// pull request cannot be read, a skill of the package cannot give its stub): said by its message,
// exit 1. The failure of every port of the area.
export class CheckFailed extends Data.TaggedError('CheckFailed')<{ message: string }> {}

export class ProjectTree extends Context.Service<
  ProjectTree,
  {
    // The files tracked or new and not ignored; with `attrs`, the vendored paths as that ref marks
    // them, else as the working tree does.
    readonly list: (root: string, attrs?: string) => Effect.Effect<string[], CheckFailed>
    // `files`, and `also` (paths a command names), read into a tree. A listed path that is not
    // there (deleted in the working tree) leaves the list; one that is there and cannot be read
    // fails the read: a check never passes on a file it did not read.
    readonly read: (root: string, files: string[], also: string[]) => Effect.Effect<Tree, CheckFailed>
    // A file's text, null when it is no file.
    readonly text: (root: string, file: string) => Effect.Effect<string | null, CheckFailed>
    readonly exists: (root: string, file: string) => Effect.Effect<boolean, CheckFailed>
  }
>()('@lntt/lntt/check/ProjectTree') {}
