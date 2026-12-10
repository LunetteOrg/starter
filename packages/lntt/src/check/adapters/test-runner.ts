// TestRunnerWorktree: the TestRunner port on a scratch git worktree (./scratch.ts), each test file a
// shell command of its own there (./shell.ts), started in `env`, whose lcov report is read from a
// temp folder.

import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { ChildProcessSpawner } from 'effect/process'
import { Git } from '../../platform/git.ts'
import { commandFor, type Level } from '../domain/test-files.ts'
import { parseLcov } from '../domain/touched.ts'
import { CheckFailed } from '../ports/project-tree.ts'
import { TestRunner } from '../ports/test-runner.ts'
import { scratch } from './scratch.ts'
import { runShell } from './shell.ts'

export const TestRunnerWorktree = (env: Record<string, string | undefined>) =>
  Layer.effect(TestRunner)(
    Effect.gen(function* () {
      const git = yield* Git
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const failed = (error: { message: string }) => new CheckFailed({ message: error.message })
      return TestRunner.of({
        copy: (project) =>
          Effect.gen(function* () {
            const { root } = yield* scratch(project)
            const out = yield* fs.makeTempDirectoryScoped({ prefix: 'lntt-cov-' })
            return {
              root,
              coverage: (level: Level, test: string) =>
                Effect.gen(function* () {
                  if (level.coverage === null) return null
                  const dir = yield* fs.makeTempDirectory({ directory: out, prefix: 'cov-' })
                  const cwd = path.join(root, level.cwd)
                  const run = yield* runShell(
                    commandFor(path, level.coverage, level, [test], dir),
                    cwd,
                    Duration.seconds(level.timeoutSeconds),
                    env,
                  ).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner))
                  // The report of a run that timed out may be cut: it is not read.
                  if (run.timedOut) return { timedOutAfter: level.timeoutSeconds }
                  const lcov = yield* fs.readFileString(path.join(dir, 'lcov.info')).pipe(Effect.option)
                  return lcov._tag === 'Some' ? parseLcov(path, lcov.value, cwd) : null
                }).pipe(Effect.mapError(failed)),
            }
          }).pipe(
            Effect.mapError(failed),
            Effect.provideService(Git, git),
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, path),
          ),
      })
    }),
  )
