// The retro area's live layers: the retrospective comment on GitHub (RetroThreadGitHub over gh)
// and the project's configuration, over Node's processes and file system. The retro command loads
// this module with import() when it runs (./cli/retro.ts).
//
// GITHUB_REPOSITORY, when the session names one, is the repository written to: read here, at the
// edge, and given to the adapter.

import { env } from 'node:process'
import * as Layer from 'effect/Layer'
import { ProjectConfigLive } from '../config/live.ts'
import { FsLive } from '../platform/fs.ts'
import { GhLive } from '../platform/gh.ts'
import { SpawnerLive } from '../platform/process.ts'
import { RetroThreadGitHub } from './adapters/github.ts'

export const retroLive = (options: { dryRun: boolean }) =>
  Layer.mergeAll(
    RetroThreadGitHub({
      ...options,
      ...(env.GITHUB_REPOSITORY ? { repository: env.GITHUB_REPOSITORY } : {}),
    }).pipe(Layer.provide(GhLive)),
    ProjectConfigLive,
  ).pipe(Layer.provide(Layer.mergeAll(SpawnerLive, FsLive)))
