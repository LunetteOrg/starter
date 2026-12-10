// TestRunner: the project's test files run for coverage, on a copy of the project, so that the
// working tree is never written. The adapters are ../adapters/test-runner.ts (TestRunnerWorktree, a
// git worktree and a shell) and ../adapters/memory.ts (TestRunnerMemory).

import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'
import type * as Scope from 'effect/Scope'
import type { Level } from '../domain/test-files.ts'
import type { Coverage } from '../domain/touched.ts'
import type { CheckFailed } from './project-tree.ts'

export interface TestCopy {
  // The project's root in the copy, which the files of a coverage report are named under.
  readonly root: string
  // One test file run with its level's coverage command, for at most the level's timeoutSeconds:
  // what its coverage says.
  readonly coverage: (level: Level, test: string) => Effect.Effect<Coverage, CheckFailed>
}

export class TestRunner extends Context.Service<
  TestRunner,
  {
    // A copy of the project at `root`, its uncommitted work included, gone when the scope closes.
    readonly copy: (root: string) => Effect.Effect<TestCopy, CheckFailed, Scope.Scope>
  }
>()('@lntt/lntt/check/TestRunner') {}
