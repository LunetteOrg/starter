// The check area's live layers: the project's files and changes on git and the file system, the
// pull requests on GitHub, the tests run in a scratch worktree, what `lntt sync` writes, the
// configuration and stdin, over Node. `lntt check` loads this module with import() when it runs
// (./cli/check.ts); `lntt review` composes ChecksLive, the areas its lenses are named after.
//
// The environment the tests start in is read here, at the edge.

import { env } from 'node:process'
import * as NodePath from '@effect/platform-node-shared/NodePath'
import * as NodeStdio from '@effect/platform-node-shared/NodeStdio'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { ProjectConfigLive } from '../config/live.ts'
import { FsLive } from '../platform/fs.ts'
import { GhLive } from '../platform/gh.ts'
import { GitLive } from '../platform/git.ts'
import { SpawnerLive } from '../platform/process.ts'
import { StdinLive } from '../platform/stdin.ts'
import { SyncFiles } from '../sync/live.ts'
import { ProjectTreeFiles } from './adapters/files.ts'
import { ChangesGit } from './adapters/git.ts'
import { PullRequestsGitHub } from './adapters/github.ts'
import { TestRunnerWorktree } from './adapters/test-runner.ts'
import { lensResults } from './app/lenses.ts'
import { Checks } from './ports/checks.ts'

const Machine = Layer.mergeAll(SpawnerLive, FsLive, NodeStdio.layer)

// What the areas read of the project.
const Project = Layer.mergeAll(ProjectTreeFiles, ChangesGit, TestRunnerWorktree(env), SyncFiles, NodePath.layer).pipe(
  Layer.provide(GitLive),
  Layer.provide(Machine),
)

export const CheckLive = Layer.mergeAll(
  Project,
  Layer.mergeAll(PullRequestsGitHub.pipe(Layer.provide(GhLive)), StdinLive).pipe(Layer.provide(Machine)),
  ProjectConfigLive,
)

// Checks over the area's use case, whatever layers its ports are given.
export const ChecksOverPorts = Layer.effect(Checks)(
  Effect.gen(function* () {
    const services = yield* Effect.context<Layer.Success<typeof Project>>()
    return Checks.of({
      lenses: (areas, options) => lensResults(areas, options).pipe(Effect.provideContext(services)),
    })
  }),
)

export const ChecksLive = ChecksOverPorts.pipe(Layer.provide(Project))
