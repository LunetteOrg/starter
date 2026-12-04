// The worktree area's live layers: the workspace on git's worktrees and the project's
// configuration, for `lntt env` (./cli/env.ts loads this module with import() when it runs); the
// lock's files and pids on the machine, for the commands that hold the lock (lntt review).

import * as Layer from 'effect/Layer'
import { ProjectConfigLive } from '../config/live.ts'
import { FsLive } from '../platform/fs.ts'
import { GitLive } from '../platform/git.ts'
import { SpawnerLive } from '../platform/process.ts'
import { LockFilesFs, PidsNode } from './adapters/lock-files.ts'
import { WorkspaceGitWorktree } from './adapters/workspace-git.ts'

export const EnvLive = Layer.mergeAll(WorkspaceGitWorktree.pipe(Layer.provide(GitLive)), ProjectConfigLive).pipe(
  Layer.provide(Layer.mergeAll(SpawnerLive, FsLive)),
)

export const LockLive = Layer.mergeAll(LockFilesFs.pipe(Layer.provide(FsLive)), PidsNode)
