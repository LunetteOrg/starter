// The review area's live layers: its adapters on the machine. The operator's home and the environment
// (the agents', Orca's, LNTT_MESSAGES_DIR) are read here, at the edge.

import { homedir } from 'node:os'
import { env } from 'node:process'
import * as Digest from 'effect/crypto/Digest'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { BranchBaseGit } from '../branch/adapters/branch-base-git.ts'
import { ChecksLive } from '../check/live.ts'
import { operatorProfileLive, ProjectConfigLive } from '../config/live.ts'
import { messagesLive } from '../messages/live.ts'
import { FsLive } from '../platform/fs.ts'
import { GhLive } from '../platform/gh.ts'
import { GitLive } from '../platform/git.ts'
import { SpawnerLive } from '../platform/process.ts'
import { LockLive } from '../worktree/live.ts'
import { AgentsProcesses } from './adapters/agents-processes.ts'
import { FollowUpIssuesGitHub } from './adapters/follow-up-issues-github.ts'
import { KeepAwakeCaffeinate } from './adapters/keep-awake-caffeinate.ts'
import { LedgerFs } from './adapters/ledger-fs.ts'
import { PromptTextsPackage } from './adapters/prompt-texts-package.ts'
import { ReviewedBranchGit } from './adapters/reviewed-branch-git.ts'
import { ReviewedTreeFs } from './adapters/reviewed-tree-fs.ts'
import { RoundProgressFile } from './adapters/round-progress-file.ts'
import { SubagentsOrca } from './adapters/subagents-orca.ts'

// What the adapters stand on.
const Machine = Layer.mergeAll(SpawnerLive, FsLive, Path.layer, Digest.layerWebCrypto)
const Tools = Layer.mergeAll(GitLive, GhLive).pipe(Layer.provide(SpawnerLive))

export const ReviewLive = Layer.mergeAll(
  AgentsProcesses(env),
  PromptTextsPackage,
  LedgerFs(homedir()).pipe(Layer.provide(operatorProfileLive(homedir()))),
  RoundProgressFile,
  ReviewedBranchGit.pipe(Layer.provide(BranchBaseGit)),
  ReviewedTreeFs,
  SubagentsOrca(env),
  KeepAwakeCaffeinate,
  FollowUpIssuesGitHub,
  messagesLive(env.LNTT_MESSAGES_DIR || undefined),
  ChecksLive,
).pipe(Layer.provideMerge(Layer.mergeAll(ProjectConfigLive, LockLive)), Layer.provide(Tools), Layer.provide(Machine))
