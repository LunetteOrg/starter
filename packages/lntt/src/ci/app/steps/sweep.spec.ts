import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { automation, candidateConfig } from '../../../testing/candidate.ts'
import { retrospectiveComment } from '../../domain/candidate-comments.ts'
import { sweep } from './sweep.ts'

const CANDIDATE = { number: 50, headRef: 'candidate/5', comments: [retrospectiveComment(candidateConfig)] }
const STRANDED = { number: 12, baseRef: 'candidate/3' }

describe('sweep', () => {
  it.effect('moves the pull requests stranded on a closed candidate onto the open one', () =>
    Effect.gen(function* () {
      const a = automation({ repository: { pullRequests: [CANDIDATE, STRANDED, { number: 1 }] } })
      assert.deepStrictEqual((yield* a.on(sweep(a.run))).move, [12])
      assert.deepStrictEqual(a.writes(), ['retarget 12', 'comment on pull request 12'])
      assert.strictEqual(a.pullRequest(12).baseRef, 'candidate/5')
    }),
  )

  it.effect('a candidate without its retrospective comment gets it before the move', () =>
    Effect.gen(function* () {
      const a = automation({ repository: { pullRequests: [{ ...CANDIDATE, comments: [] }, STRANDED] } })
      yield* a.on(sweep(a.run))
      assert.deepStrictEqual(a.writes(), ['comment on pull request 50', 'retarget 12', 'comment on pull request 12'])
    }),
  )

  it.effect('with no candidate open, one is created for them', () =>
    Effect.gen(function* () {
      const a = automation({ repository: { pullRequests: [STRANDED], branches: { 'candidate/3': 'three' } } })
      yield* a.on(sweep(a.run))
      assert.match(a.pullRequest(12).baseRef, /^candidate\//)
    }),
  )

  it.effect('nothing stranded: the lists are read, nothing is written', () =>
    Effect.gen(function* () {
      const a = automation({ repository: { pullRequests: [{ number: 1 }] } })
      assert.deepStrictEqual((yield* a.on(sweep(a.run))).move, [])
      assert.deepStrictEqual(a.repository.asked, ['candidates', 'open pull requests'])
    }),
  )
})
