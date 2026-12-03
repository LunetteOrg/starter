import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { memorySpawner, type Said } from '../../testing/spawner.ts'
import { LinkedIssue } from '../ports/linked-issue.ts'
import { LinkedIssueOrca } from './orca.ts'

// LinkedIssueOrca over Orca's CLI in memory: what `orca worktree current --json` says.
const linked = (host: string, said: Said) => {
  const spawner = memorySpawner(() => said)
  return Effect.flatMap(LinkedIssue, (port) => port.issue).pipe(
    Effect.provide(LinkedIssueOrca(host)),
    Effect.provide(spawner.layer),
    Effect.map((issue) => ({ issue, asked: spawner.asked.map((a) => [a.command, ...a.args].join(' ')) })),
  )
}

const ANSWER = JSON.stringify({ ok: true, result: { worktree: { linkedIssue: 77 } } })

describe('LinkedIssueOrca', () => {
  it.effect("in Orca: the worktree's linked issue", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* linked('orca', { out: ANSWER }), {
        issue: 77,
        asked: ['orca worktree current --json'],
      })
    }),
  )

  it.effect('elsewhere: no issue, and Orca is not asked', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* linked('terminal', { out: ANSWER }), { issue: null, asked: [] })
    }),
  )

  it.effect('an Orca that is missing, fails, or says nothing usable links no issue', () =>
    Effect.gen(function* () {
      for (const said of [
        'missing',
        { out: ANSWER, code: 1 },
        { out: 'not json' },
        { out: JSON.stringify({ result: { worktree: {} } }) },
      ] as const) {
        assert.strictEqual((yield* linked('orca', said)).issue, null)
      }
    }),
  )
})
