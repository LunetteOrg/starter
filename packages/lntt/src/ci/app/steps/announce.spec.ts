import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { automation, candidateConfig } from '../../../testing/candidate.ts'
import type { MemoryIssue } from '../../adapters/candidate-memory.ts'
import { announceComment } from '../../domain/candidate-comments.ts'
import { announce } from './announce.ts'

const CANDIDATE = { number: 40, headRefName: 'candidate/4' }
const TOLD = announceComment(candidateConfig, { candidateBranch: 'candidate/4', candidatePr: 40 })

const told = (issues: MemoryIssue[], ...bodies: string[]) => {
  const a = automation({ repository: { issues } })
  return Effect.map(
    a.on(
      announce(
        a.run,
        CANDIDATE,
        bodies.map((body) => ({ body })),
      ),
    ),
    (result) => ({ ...a, ...result }),
  )
}

describe('announce', () => {
  it.effect('an issue named twice gets one comment; a closed one and a pull request none', () =>
    Effect.gen(function* () {
      const issues = [{ number: 5 }, { number: 6, closed: true }, { number: 7, isPr: true }]
      const a = yield* told(issues, 'Closes #5\nFixes #6', 'Resolves #5\nCloses #7')
      assert.deepStrictEqual([a.announced, a.open, a.failures], [[5], [5], []])
      assert.deepStrictEqual(a.issue(5).comments, [TOLD])
      assert.match(TOLD, /candidate 4 \(#40\)/)
    }),
  )

  it.effect('an issue already told is open, and is not told again', () =>
    Effect.gen(function* () {
      const a = yield* told([{ number: 69, comments: ['before', TOLD] }], 'Closes #69')
      assert.deepStrictEqual([a.announced, a.open], [[], [69]])
      assert.deepStrictEqual(a.writes(), [])
    }),
  )

  it.effect("another repository's issue is skipped with a line; one that cannot be read is in the failures", () =>
    Effect.gen(function* () {
      const a = yield* told([{ number: 5 }], 'Closes o/other#3\nCloses #9\nCloses #5')
      assert.include(a.lines, 'candidate: o/other#3 is in another repository, skipping it.')
      assert.deepStrictEqual(a.announced, [5])
      assert.deepStrictEqual(a.failures, ['#9: issue 9: not found'])
    }),
  )
})
