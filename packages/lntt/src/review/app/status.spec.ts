import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { BRANCH, LIVE, reviewWorld, SAVED_BLOCKER, stateOf } from '../../testing/review-branch.ts'
import { savedAt } from '../adapters/ledger-memory.ts'
import type { ReviewOutcome } from '../domain/outcome.ts'
import type { ReviewState } from '../domain/state.ts'
import { type StatusForm, status } from './status.ts'

type Shown = { branch: string | null; running: number | null; state: Record<string, unknown> | null }

// One status on a branch whose state is `saved`.
const world = (saved?: unknown) => {
  const w = reviewWorld()
  w.config.data = { delivery: { review: { maxRounds: 4 } } }
  if (saved !== undefined) w.putState(saved)
  const ask = (form: StatusForm) =>
    Effect.map(w.run(status(form)), ({ answer, failed }) => ({
      ended: answer?.outcome ?? ('failed' as ReviewOutcome | 'failed'),
      text: (answer?.lines ?? []).join('\n'),
      document: answer?.document as Shown,
      noRound: answer?.noRound,
      failed,
    }))
  return Object.assign(w, { status: ask })
}

describe('what status says of a branch', () => {
  it.effect('a clean round: its counts folded and its one line; the document, the whole state', () =>
    Effect.gen(function* () {
      const w = world(stateOf())
      const r = yield* w.status('summary')
      assert.strictEqual(r.ended, 'clean')
      assert.deepStrictEqual(r.text.split('\n').slice(0, 9), [
        'findings: 0',
        'open: 0',
        'refuted: 0',
        'repeated: 0',
        'closed: 0',
        'failed: 0',
        'partial: 0',
        'skipped: 0',
        'rounds: 1',
      ])
      assert.match(
        r.text,
        /\nlntt review: feat\/1\/x: round 1 of 4, reviewed abc1234, clean; 0 open, 0 replied, 0 closed, 1\.5k tokens, \$0\.01$/,
      )
      const { ended, document } = yield* w.status('document')
      assert.deepStrictEqual([ended, document.branch, document.running], ['clean', BRANCH, null])
      const { current, merged, round, maxRounds, limit, clean, updated } = document.state ?? {}
      assert.deepStrictEqual([current, merged], [true, null])
      assert.deepStrictEqual([round, maxRounds, limit, clean], [1, 4, 4, true])
      assert.match(String(updated), /^\d{4}-\d\d-\d\dT/)
    }),
  )

  it.effect('a note, or a fix no round has read, is something to act on', () =>
    Effect.gen(function* () {
      const note = { ...SAVED_BLOCKER, severity: 'note', verdict: 'unverified' } as typeof SAVED_BLOCKER
      const open = yield* world(stateOf([note])).status('summary')
      assert.strictEqual(open.ended, 'open')
      assert.match(open.text, /, not clean; 1 open \(0 blocking\)/)
      const { ended, document } = yield* world(stateOf([], { unread: 'def5678' })).status('document')
      const { clean, unread, open: findings } = document.state ?? {}
      assert.deepStrictEqual([ended, clean, unread, findings], ['open', false, 'def5678', []])
    }),
  )

  it.effect('the lines of the pull request body alone, with the outcome of status', () =>
    Effect.gen(function* () {
      const w = world(stateOf([SAVED_BLOCKER]))
      const entry = { round: 1, path: 'c.md', line: 2, cited: 'x', what: 'stale' }
      w.putClosed([
        { ...entry, id: 'f1', severity: 'blocker', outcome: 'followed-up', issue: 12, decided: true },
        { ...entry, id: 'f2', severity: 'note', outcome: 'pre-existing', reason: 'r' },
      ])
      const r = yield* w.status('body')
      assert.deepStrictEqual(
        [r.ended, r.text.split('\n')],
        [
          'open',
          [
            '- f1 [blocker] `c.md:2` — stale — followed up: #12 (decided by a person)',
            '- f2 [note] [pre-existing] `c.md:2` — stale — open',
          ],
        ],
      )
    }),
  )

  it.effect('a confirmed blocker is open, with its line; at the limit, limit; clean at the limit is clean', () =>
    Effect.gen(function* () {
      const open = yield* world(stateOf([SAVED_BLOCKER])).status('summary')
      assert.strictEqual(open.ended, 'open')
      assert.match(open.text, /, not clean; 1 open \(1 blocking\)/)
      assert.match(open.text, /^ {2}f1 blocker confirmed a\.ts:1 — wrong$/m)
      const one = { delivery: { review: { maxRounds: 1 } } }
      const last = world(stateOf([SAVED_BLOCKER]))
      last.config.data = one
      const { ended, document } = yield* last.status('document')
      assert.deepStrictEqual([ended, document.state?.atLimit, document.state?.limit], ['limit', true, 1])
      const clean = world(stateOf())
      clean.config.data = one
      assert.strictEqual((yield* clean.status('summary')).ended, 'clean')
    }),
  )

  it.effect('no state, only another branch’s, or a detached HEAD: no round, said, the document with none', () =>
    Effect.gen(function* () {
      const none = yield* world().status('summary')
      const line = 'lntt review: no round on feat/1/x yet'
      assert.deepStrictEqual([none.ended, none.text, none.noRound], ['no round', line, line])
      const w = world()
      w.putState(stateOf([], { branch: 'feat/2/y' }), 'feat/2/y')
      const other = yield* w.status('document')
      assert.deepStrictEqual(
        [other.ended, other.document],
        ['no round', { branch: BRANCH, running: null, state: null }],
      )
      w.repo.detach()
      const detached = yield* w.status('summary')
      assert.deepStrictEqual(
        [detached.ended, detached.text],
        ['no round', 'lntt review: no round on detached HEAD yet'],
      )
    }),
  )

  it.effect('a state that cannot be read is a failure', () =>
    Effect.gen(function* () {
      for (const text of ['{', 'null', '[]', '{"branch":"feat/1/x","round":1,"reviewed":null}']) {
        assert.strictEqual(
          (yield* world(text).status('summary')).failed,
          `${savedAt('state', BRANCH)} cannot be read: pnpm exec lntt review status --clear removes it`,
          text,
        )
      }
    }),
  )

  it.effect('a state written before a field existed reads with its default', () =>
    Effect.gen(function* () {
      const old = stateOf([SAVED_BLOCKER]) as Omit<Partial<ReviewState>, 'result'> & {
        result: Partial<ReviewState['result']>
      }
      delete old.result.blocking
      delete old.result.skipped
      delete old.result.closed
      delete old.rounds
      const { state } = (yield* world(old).status('document')).document
      assert.deepStrictEqual(
        [state?.blocking, state?.skipped, state?.repeated, state?.rounds],
        [['blocker', 'warning'], [], [], []],
      )
    }),
  )

  it.effect('the command that holds the worktree is named with its pid; a lock just created names none yet', () =>
    Effect.gen(function* () {
      const w = world(stateOf())
      for (const holder of ['lntt review', 'lntt review reply']) {
        w.hold(`${LIVE} ${holder}`)
        assert.include((yield* w.status('summary')).text, `${holder} is running (pid ${LIVE})`)
        assert.strictEqual((yield* w.status('document')).document.running, LIVE)
      }
      w.hold('')
      assert.strictEqual((yield* w.status('document')).document.running, null)
    }),
  )

  it.effect('closed findings that cannot be read are none', () =>
    Effect.gen(function* () {
      const w = world(stateOf())
      w.ledger.closed.set(BRANCH, '{')
      const { state } = (yield* w.status('document')).document
      assert.deepStrictEqual(state?.closed, [])
    }),
  )

  it.effect('a lens with no brief that lntt does not ship fails it, as it does the round', () =>
    Effect.gen(function* () {
      const w = world(stateOf())
      w.withConfig((review) => {
        review.reviewers = { custom: { with: [{ kind: 'claude', model: 'sonnet' }] } }
      })
      assert.strictEqual(
        (yield* w.status('summary')).failed,
        'delivery.review.reviewers.custom needs a brief: no lens custom ships',
      )
    }),
  )

  it.effect('a ledger that cannot be reached is the failure, before anything else is read', () =>
    Effect.gen(function* () {
      const w = world()
      w.ledger.fails = 'no place for the rounds'
      w.config.invalid = 'not valid'
      assert.strictEqual((yield* w.status('summary')).failed, 'no place for the rounds')
    }),
  )
})
