import { assert, describe, it } from '@effect/vitest'
import * as Result from 'effect/Result'
import { closedFindings, roundState } from './saved.ts'

const saved = (text: string) => ({ where: '/place/state/x.json', text, updated: new Date(0) })
const BRANCH = 'feat/1/x'

describe('what the ledger keeps, read back', () => {
  it('a state that names another branch, or is cut short, fails a round: never a round on a guess', () => {
    const state = { branch: BRANCH, round: 1 }
    assert.deepStrictEqual(Result.getOrNull(roundState(saved(JSON.stringify(state)), BRANCH)), state as never)
    for (const [text, said] of [
      [
        JSON.stringify({ ...state, branch: 'feat/2/y' }),
        /^\/place\/state\/x\.json cannot be read: pnpm exec lntt review status --clear removes it$/,
      ],
      ['null', /cannot be read: pnpm exec lntt review status --clear removes it$/],
      ['{"branch": "feat/1/x", "rou', /JSON/],
    ] as const) {
      const read = roundState(saved(text), BRANCH)
      assert.ok(Result.isFailure(read), text)
      assert.match(read.failure.message, said)
    }
  })

  it('closed findings of another branch are none; ones that cannot be read are null', () => {
    const closed = [{ id: 'f1' }]
    assert.deepStrictEqual(closedFindings(JSON.stringify({ branch: BRANCH, closed }), BRANCH), closed as never)
    assert.deepStrictEqual(closedFindings(JSON.stringify({ branch: 'feat/2/y', closed }), BRANCH), [])
    for (const text of ['{"branch": "feat/1/x", "clo', '{"branch": "feat/1/x"}', 'null'])
      assert.strictEqual(closedFindings(text, BRANCH), null, text)
  })
})
