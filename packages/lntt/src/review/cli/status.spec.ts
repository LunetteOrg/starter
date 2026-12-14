import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { BRANCH, reviewWorld, SAVED_BLOCKER, stateOf } from '../../testing/review-branch.ts'
import { lnttReview } from '../../testing/review-command.ts'
import { savedAt } from '../adapters/ledger-memory.ts'

const NO_ROUND = 'lntt review: no round on feat/1/x yet'

// A branch whose state is `saved`.
const world = (saved?: unknown) => {
  const w = reviewWorld()
  if (saved !== undefined) w.putState(saved)
  return w
}

describe('lntt review status', () => {
  it.effect('the summary, or the document as JSON, with the exit code of the outcome', () =>
    Effect.gen(function* () {
      const clean = yield* lnttReview(['status'], world(stateOf()))
      assert.strictEqual(clean.code, 0)
      assert.match(clean.out, /^findings: 0\n[\s\S]*\nlntt review: feat\/1\/x: round 1 of 4, /)
      const open = yield* lnttReview(['status', '--json'], world(stateOf([SAVED_BLOCKER])))
      assert.deepStrictEqual([open.code, JSON.parse(open.out).state.open.length, open.err], [1, 1, ''])
      const limit = world(stateOf([SAVED_BLOCKER], { round: 4 }))
      assert.strictEqual((yield* lnttReview(['status'], limit)).code, 3)
    }),
  )

  it.effect('no round: exit 4, said on stdout; as a document; and on stderr beside the lines of a body', () =>
    Effect.gen(function* () {
      const said = yield* lnttReview(['status'])
      assert.deepStrictEqual([said.code, said.out, said.err], [4, NO_ROUND, ''])
      const json = yield* lnttReview(['status', '--json'])
      assert.deepStrictEqual([json.code, JSON.parse(json.out)], [4, { branch: BRANCH, running: null, state: null }])
      const body = yield* lnttReview(['status', '--body'])
      assert.deepStrictEqual([body.code, body.out, body.err], [4, '', NO_ROUND])
    }),
  )

  it.effect('a failure is one error line, exit 1: an unreadable state, a lens with no brief', () =>
    Effect.gen(function* () {
      const unreadable = yield* lnttReview(['status'], world('{'))
      assert.deepStrictEqual(
        [unreadable.code, unreadable.err],
        [
          1,
          `lntt review: error: ${savedAt('state', BRANCH)} cannot be read: pnpm exec lntt review status --clear removes it`,
        ],
      )
      const w = world(stateOf())
      w.withConfig((review) => {
        review.reviewers = { custom: { with: [{ kind: 'claude', model: 'sonnet' }] } }
      })
      const lens = yield* lnttReview(['status'], w)
      assert.deepStrictEqual(
        [lens.code, lens.out, lens.err],
        [1, '', 'lntt review: error: delivery.review.reviewers.custom needs a brief: no lens custom ships'],
      )
    }),
  )

  it.effect('--query leaves the document to the runner, with the exit code of the outcome', () =>
    Effect.gen(function* () {
      const { code, out, query } = yield* lnttReview(
        ['status', '--query', '.state.round'],
        world(stateOf([SAVED_BLOCKER])),
      )
      assert.deepStrictEqual([code, out], [0, ''])
      assert.deepInclude(query, { expression: '.state.round', json: false, command: 'lntt review', code: 1 })
      assert.strictEqual(JSON.parse(query?.input ?? '').state.round, 1)
      assert.strictEqual(query?.onFailure, undefined)
      for (const given of ['--query=--help', '--query=--', '--query='])
        assert.strictEqual((yield* lnttReview(['status', given])).query?.expression, given.slice('--query='.length))
    }),
  )

  it.effect('--query with no round: a failure of jq while running exits 4 with that line, any other as jq’s', () =>
    Effect.gen(function* () {
      const { query } = yield* lnttReview(['status', '--json', '--query', '.state.findings[]'])
      assert.deepInclude(query, { code: 4, json: true })
      assert.deepStrictEqual(query?.onFailure?.(5), { code: 4, line: NO_ROUND })
      assert.strictEqual(query?.onFailure?.(3), null)
    }),
  )

  it.effect('flags that do not go together: exit 2, nothing removed', () =>
    Effect.gen(function* () {
      for (const [args, message] of [
        [['--clear', '--json'], '--clear does not take --json'],
        [['--clear', '--query', '.'], '--clear does not take --query'],
        [['--body', '--json'], '--body goes alone'],
        [['--body', '--query', '.'], '--body goes alone'],
        [['--body', '--clear'], '--body goes alone'],
        [['--body', '--prune'], '--body goes alone'],
        [['--prune', '--clear'], '--prune takes only --dry-run'],
        [['--prune', '--json'], '--prune takes only --dry-run'],
        [['--dry-run'], '--dry-run goes with --prune'],
      ] as const) {
        const w = world('{')
        const r = yield* lnttReview(['status', ...args], w)
        assert.deepStrictEqual([r.code, r.out, r.err], [2, '', `lntt review: ${message}`], JSON.stringify(args))
        assert.strictEqual(w.ledger.states.size, 1)
      }
    }),
  )

  it.effect('--clear and --prune remove, exit 0; refused, exit 1 with the error line', () =>
    Effect.gen(function* () {
      const w = world(stateOf())
      const refused = yield* lnttReview(['status', '--clear'], w)
      assert.strictEqual(refused.code, 1)
      assert.match(refused.err, /^lntt review: error: the state is feat\/1\/x's, .*: nothing cleared$/)
      w.repo.merged = { merged: true, why: 'in origin/main' }
      assert.strictEqual((yield* lnttReview(['status', '--clear'], w)).code, 0)
      assert.strictEqual(w.ledger.states.size, 0)
      w.putState('{}', 'feat/2/gone')
      const dry = yield* lnttReview(['status', '--prune', '--dry-run'], w)
      assert.deepStrictEqual([dry.code, w.ledger.states.size], [0, 1])
      assert.match(dry.out, /^lntt review: would prune feat\/2\/gone/)
      assert.strictEqual((yield* lnttReview(['status', '--prune'], w)).code, 0)
      assert.strictEqual(w.ledger.states.size, 0)
    }),
  )
})

describe('lntt review cost', () => {
  it.effect('the line, the document, or the query left to the runner; exit 0 with findings open', () =>
    Effect.gen(function* () {
      const w = world(stateOf([SAVED_BLOCKER]))
      const line = yield* lnttReview(['cost'], w)
      assert.deepStrictEqual([line.code, line.out], [0, '1 round, 1.5k tokens, 0.01 USD'])
      assert.strictEqual(JSON.parse((yield* lnttReview(['cost', '--json'], w)).out).total.usd, 0.01)
      const asked = yield* lnttReview(['cost', '--query', '.total.usd'], w)
      assert.deepStrictEqual([asked.code, asked.out, asked.query?.command], [0, '', 'lntt review'])
      assert.strictEqual(asked.query?.code, undefined)
      const broken = yield* lnttReview(['cost'], world('{'))
      assert.strictEqual(broken.code, 1)
      assert.match(broken.err, /^lntt review: error: /)
    }),
  )
})
