// The branch area's live layers: the checkout on git, the issues on GitHub, the issue Orca links
// to the worktree, the project's configuration and stdin, over Node's processes and file system.
// The branch's commands load this module with import() when they run (./cli/branch.ts).
//
// The host the session runs in is read here, at the edge, from the environment.

import { env } from 'node:process'
import * as NodeStdio from '@effect/platform-node-shared/NodeStdio'
import * as Layer from 'effect/Layer'
import { ProjectConfigLive } from '../config/live.ts'
import { FsLive } from '../platform/fs.ts'
import { GhLive } from '../platform/gh.ts'
import { GitLive } from '../platform/git.ts'
import { SpawnerLive } from '../platform/process.ts'
import { StdinLive } from '../platform/stdin.ts'
import { BranchBaseGit } from './adapters/branch-base-git.ts'
import { CheckoutGit } from './adapters/git.ts'
import { BranchIssuesGitHub } from './adapters/github.ts'
import { LinkedIssueOrca } from './adapters/orca.ts'
import { detectSessionHost } from './domain/session-host.ts'

export const BranchLive = Layer.mergeAll(
  CheckoutGit.pipe(Layer.provide(BranchBaseGit), Layer.provide(Layer.mergeAll(GitLive, GhLive))),
  BranchIssuesGitHub.pipe(Layer.provide(GhLive)),
  LinkedIssueOrca(detectSessionHost(env)),
  ProjectConfigLive,
  StdinLive,
).pipe(Layer.provide(Layer.mergeAll(SpawnerLive, FsLive, NodeStdio.layer)))
