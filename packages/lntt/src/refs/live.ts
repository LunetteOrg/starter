// The refs area's live layers: the titles on GitHub and the remotes on git (RefTitlesGitHub), the
// cache in the git directory (RefCacheFiles), and stdin, over Node's processes and file system.
// `lntt refs` loads this module with import() when it runs (./cli/refs.ts).
//
// refsOverRun is the same adapters with git and gh run through a RefsRun, the cache on this
// machine's file system: what the library's resolveRefs (src/lib/refs.ts) runs on.

import * as NodeFileSystem from '@effect/platform-node-shared/NodeFileSystem'
import * as NodeStdio from '@effect/platform-node-shared/NodeStdio'
import * as Layer from 'effect/Layer'
import { ChildProcessSpawner } from 'effect/process'
import { FsLive } from '../platform/fs.ts'
import { GhLive } from '../platform/gh.ts'
import { GitLive } from '../platform/git.ts'
import { SpawnerLive } from '../platform/process.ts'
import { StdinLive } from '../platform/stdin.ts'
import { RefCacheFiles } from './adapters/cache-files.ts'
import { RefTitlesGitHub } from './adapters/github.ts'
import { spawnerOver } from './adapters/run.ts'
import type { RefsRun } from './domain/refs.ts'

const adapters = Layer.mergeAll(RefTitlesGitHub, RefCacheFiles).pipe(Layer.provide(Layer.mergeAll(GitLive, GhLive)))

export const RefsLive = Layer.mergeAll(adapters, StdinLive).pipe(
  Layer.provide(Layer.mergeAll(SpawnerLive, FsLive, NodeStdio.layer)),
)

export const refsOverRun = (run: RefsRun) =>
  adapters.pipe(
    Layer.provide(NodeFileSystem.layer),
    Layer.provide(Layer.succeed(ChildProcessSpawner.ChildProcessSpawner)(spawnerOver(run))),
  )
