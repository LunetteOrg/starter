// A branch world in memory for the specs of the branch area's use cases (src/branch/app/): a
// a host links, the project's configuration and stdin; `run` gives a use case's failure, stdout
// and stderr.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as TestConsole from 'effect/testing/TestConsole'
import { BranchIssuesMemory, CheckoutMemory, type CheckoutState, LinkedIssueMemory } from '../branch/adapters/memory.ts'
import type { IssueData } from '../branch/domain/convention.ts'
import type { BranchIssues } from '../branch/ports/branch-issues.ts'
import type { BranchFailed, Checkout } from '../branch/ports/checkout.ts'
import type { LinkedIssue } from '../branch/ports/linked-issue.ts'
import { ProjectConfigMemory } from '../config/adapters/memory.ts'
import type { ProjectConfig } from '../config/ports/project-config.ts'
import { StdinMemory } from '../platform/stdin.ts'
import type { Stdin } from '../ports/stdin.ts'

export const ISSUE_77: IssueData = {
  title: 'Branch names follow type/issue/slug whatever tool creates the worktree',
  labels: [{ name: 'enhancement' }],
  type: null,
}
export const NO_SLUG: IssueData = { title: '🚀', labels: [], type: null }

export function world() {
  const state = {
    checkout: { branch: 'main', branches: [], candidates: {}, renamed: [] } as CheckoutState,
    issues: {} as Record<number, IssueData>,
    linked: null as number | null,
    config: {} as Record<string, unknown>,
    // What the loader says of a configuration that does not validate.
    refused: null as string | null,
    // What stdin holds, or why it cannot be read.
    stdin: '' as string,
    unread: undefined as string | undefined,
  }
  const run = <E extends BranchFailed>(
    program: Effect.Effect<void, E, Checkout | BranchIssues | LinkedIssue | ProjectConfig | Stdin>,
  ) =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(program).pipe(Effect.option)
      return {
        error: failure._tag === 'Some' ? failure.value.message : null,
        out: (yield* TestConsole.logLines).join('\n'),
        err: (yield* TestConsole.errorLines).join('\n'),
      }
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          CheckoutMemory(state.checkout),
          BranchIssuesMemory(state.issues),
          LinkedIssueMemory(state.linked),
          ProjectConfigMemory({
            get data() {
              return state.config
            },
            get invalid() {
              return state.refused
            },
          }).layer,
          StdinMemory(state.stdin, state.unread),
          Layer.fresh(TestConsole.layer),
        ),
      ),
    )
  return Object.assign(state, { run })
}
