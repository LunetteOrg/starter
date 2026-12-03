// LinkedIssueOrca: the LinkedIssue port on Orca's CLI (`orca worktree current --json`), when the
// session runs in Orca (`host`, read at the edge: ../live.ts); elsewhere no issue is linked.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { ChildProcessSpawner } from 'effect/process'
import { run } from '../../platform/process.ts'
import { LinkedIssue } from '../ports/linked-issue.ts'

// What `orca worktree current --json` answers, as far as the linked issue goes.
interface Current {
  result?: { worktree?: { linkedIssue?: unknown } }
}

const parsed = (out: string): Current | null => {
  try {
    return JSON.parse(out) as Current
  } catch {
    return null
  }
}

export const LinkedIssueOrca = (host: string) =>
  Layer.effect(LinkedIssue)(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const issue =
        host !== 'orca'
          ? Effect.succeed(null)
          : run('orca', ['worktree', 'current', '--json']).pipe(
              Effect.map(({ out, code }) => {
                const linked = code === 0 ? parsed(out)?.result?.worktree?.linkedIssue : undefined
                return typeof linked === 'number' ? linked : null
              }),
              Effect.orElseSucceed(() => null),
              Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
            )
      return LinkedIssue.of({ issue })
    }),
  )
