// ProjectFiles: the files `lntt sync` writes in a project and `lntt check` reads back, by their path
// from the project's root: AGENTS.md, the stub folders of the skill directories, .claude/settings.json
// and the workflows. The adapter is ../adapters/files.ts (ProjectFilesFs); the specs run it on a
// file system in memory.

import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'
import type { Folder } from '../domain/skills.ts'
import type { SyncFailed } from './shipped.ts'

export class ProjectFiles extends Context.Service<
  ProjectFiles,
  {
    // A file's text, null when it is no file.
    readonly read: (root: string, file: string) => Effect.Effect<string | null, SyncFailed>
    // A file written whole, its folder made when missing.
    readonly write: (root: string, file: string, text: string) => Effect.Effect<void, SyncFailed>
    // The names a folder holds; none when there is no folder.
    readonly names: (root: string, dir: string) => Effect.Effect<string[], SyncFailed>
    // A folder of a skill directory, null when there is none; a file in its place holds itself, so
    // it clashes like a skill of the project's own.
    readonly folder: (root: string, path: string) => Effect.Effect<Folder | null, SyncFailed>
    // A folder made to hold one file alone: what else it holds is removed.
    readonly holdOnly: (root: string, dir: string, file: string, text: string) => Effect.Effect<void, SyncFailed>
    // A folder or a file removed, with what it holds.
    readonly remove: (root: string, path: string) => Effect.Effect<void, SyncFailed>
  }
>()('@lntt/lntt/sync/ProjectFiles') {}
