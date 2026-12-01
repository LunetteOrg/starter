// The board's live layers: its port on GitHub (BoardStoreGitHub over gh) and the project's
// configuration, over Node's processes and file system. The board's command loads this module
// with import() when it runs (./cli/board.ts), so src/main.ts loads it only for lntt board.
//
// GITHUB_REPOSITORY, when the session names one, is the repository the Ready check speaks for:
// read here, at the edge, and given to the adapter.

import { env } from 'node:process'
import * as Layer from 'effect/Layer'
import { ProjectConfigLive } from '../config/live.ts'
import { FsLive } from '../platform/fs.ts'
import { GhLive } from '../platform/gh.ts'
import { SpawnerLive } from '../platform/process.ts'
import { BoardStoreGitHub } from './adapters/github.ts'

export const BoardLive = Layer.mergeAll(
  BoardStoreGitHub(env.GITHUB_REPOSITORY ? { repository: env.GITHUB_REPOSITORY } : {}).pipe(Layer.provide(GhLive)),
  ProjectConfigLive,
).pipe(Layer.provide(Layer.mergeAll(SpawnerLive, FsLive)))
