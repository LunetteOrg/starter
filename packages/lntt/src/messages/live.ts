// The messages area's live layers: the mailbox as files in the git common directory, or in
// LNTT_MESSAGES_DIR (MailboxFiles), the worktrees git lists (CheckedOutGit), the configuration and
// stdin, over Node's processes and file system. The commands load this module with import() when
// they run (./cli/messages.ts); `lntt worktree start` and `lntt review`, not yet in the shape of
// docs/adr/lntt-architecture.md, compose messagesLive into their own live layers.

import { env } from 'node:process'
import * as NodeStdio from '@effect/platform-node-shared/NodeStdio'
import * as Layer from 'effect/Layer'
import { ProjectConfigLive } from '../config/live.ts'
import { FsLive } from '../platform/fs.ts'
import { GitLive } from '../platform/git.ts'
import { SpawnerLive } from '../platform/process.ts'
import { StdinLive } from '../platform/stdin.ts'
import { MailboxFiles } from './adapters/files.ts'
import { CheckedOutGit } from './adapters/git.ts'

// The mailbox and the worktrees; `dir` replaces the mailbox's place (LNTT_MESSAGES_DIR).
export const messagesLive = (dir: string | undefined) =>
  Layer.mergeAll(MailboxFiles(dir), CheckedOutGit).pipe(
    Layer.provide(GitLive),
    Layer.provide(Layer.mergeAll(SpawnerLive, FsLive)),
  )

export const MessagesLive = Layer.mergeAll(
  messagesLive(env.LNTT_MESSAGES_DIR || undefined),
  ProjectConfigLive,
  StdinLive.pipe(Layer.provide(Layer.mergeAll(FsLive, NodeStdio.layer))),
)
