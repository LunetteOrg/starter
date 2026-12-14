// The worktree area's live layers: the workspace on git's worktrees and the project's
// configuration, for `lntt env` (./cli/env.ts loads this module with import() when it runs); the
// lock's files and pids on the machine, for the commands that hold the lock (lntt review); a start
// on its host, for `lntt worktree start` (./cli/worktree.ts).
//
// The host the session runs in and the mailbox's directory (LNTT_MESSAGES_DIR) are read here, at
// the edge, from the environment.

import { env } from 'node:process'
import * as Layer from 'effect/Layer'
import { BranchBaseGit } from '../branch/adapters/branch-base-git.ts'
import { BranchIssuesGitHub } from '../branch/adapters/github.ts'
import { ProjectConfigLive } from '../config/live.ts'
import { messagesLive } from '../messages/live.ts'
import { FsLive } from '../platform/fs.ts'
import { GhLive } from '../platform/gh.ts'
import { GitLive } from '../platform/git.ts'
import { SpawnerLive } from '../platform/process.ts'
import { ApprovalsFiles } from './adapters/approvals-files.ts'
import { BasesGit } from './adapters/bases-git.ts'
import { BriefsFiles } from './adapters/briefs-files.ts'
import { HostGit, HostHerdr, HostOrca } from './adapters/host.ts'
import { LockFilesFs, PidsNode } from './adapters/lock-files.ts'
import { WorkspaceGitWorktree } from './adapters/workspace-git.ts'
import { type WorktreeHost, worktreeHost } from './domain/agent.ts'

const Machine = Layer.mergeAll(SpawnerLive, FsLive)

const Workspaces = WorkspaceGitWorktree.pipe(Layer.provide(GitLive))

export const EnvLive = Layer.mergeAll(Workspaces, ProjectConfigLive).pipe(Layer.provide(Machine))

export const LockLive = Layer.mergeAll(LockFilesFs.pipe(Layer.provide(FsLive)), PidsNode)

const hosts = { orca: HostOrca, herdr: HostHerdr, git: HostGit }

// A start on `host`, else on the host the session runs in.
export const startLive = (host: WorktreeHost | undefined) => {
  const mailbox = messagesLive(env.LNTT_MESSAGES_DIR || undefined)
  return Layer.mergeAll(
    hosts[host ?? worktreeHost(env)],
    ApprovalsFiles.pipe(Layer.provide(mailbox)),
    BriefsFiles,
    BasesGit.pipe(Layer.provide(BranchBaseGit)),
    BranchIssuesGitHub,
    ProjectConfigLive,
  ).pipe(
    Layer.provideMerge(Layer.mergeAll(Workspaces, mailbox)),
    Layer.provide(Layer.mergeAll(GitLive, GhLive)),
    Layer.provide(Machine),
  )
}
