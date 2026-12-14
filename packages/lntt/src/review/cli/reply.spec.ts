import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { BLOCKER, reviewWorld } from '../../testing/review-branch.ts'
import { lnttReview } from '../../testing/review-command.ts'

// A branch whose round left one note open, f1; `commit` one after it.
const withNote = (commit = false) =>
  Effect.gen(function* () {
    const w = reviewWorld()
    w.agent.answers.REVIEW = '- [note] a.ts:1 — n — a'
    yield* w.round()
    if (commit) w.repo.commit({ 'a.ts': 'export const a = 3' })
    return w
  })

describe('lntt review reply: how a finding ends, as it is written', () => {
  for (const [args, ending] of [
    // The answer, in quotes or in words.
    [['f1', 'the name is the API’s'], { outcome: 'dropped', reason: 'the name is the API’s' }],
    [['f1', 'the', 'name', 'is', 'fine'], { outcome: 'dropped', reason: 'the name is fine' }],
    // One that holds a flag, or starts with a dash: quoted, or after --.
    [['f1', 'no --issue covers it'], { outcome: 'dropped', reason: 'no --issue covers it' }],
    [['f1', '--', 'no', '--issue', 'covers', 'it'], { outcome: 'dropped', reason: 'no --issue covers it' }],
    [['f1', '--', '- a list'], { outcome: 'dropped', reason: '- a list' }],
    // A flag, before the finding or after it.
    [['f1', '--fixed'], { outcome: 'fixed', commit: 'c3' }],
    [['--fixed', 'f1'], { outcome: 'fixed', commit: 'c3' }],
    [['f1', '--issue', '12'], { outcome: 'followed-up', issue: 12 }],
    [['f1', '--issue', '#12'], { outcome: 'followed-up', issue: 12 }],
    [['f1', '--decided', 'out of scope'], { outcome: 'dropped', reason: 'out of scope', decided: true }],
    [['f1', '--decided=- as agreed'], { outcome: 'dropped', reason: '- as agreed', decided: true }],
  ] as const) {
    it.effect(JSON.stringify(args), () =>
      Effect.gen(function* () {
        const r = yield* lnttReview(['reply', ...args], yield* withNote(true))
        assert.strictEqual(r.code, 0, r.err)
        assert.deepStrictEqual(JSON.parse(r.out), { id: 'f1', ...ending })
      }),
    )
  }
})

describe('lntt review reply: what it refuses, with exit 2 and nothing closed', () => {
  const OWN = [
    [['f1'], 'give the finding and the answer'],
    [['f1', '  '], 'give the finding and the answer'],
    [['', 'no'], 'give the finding first, then the answer or how it ended'],
    [
      ['f1', '--fixed', 'now'],
      '--fixed takes no words beside it: quote an answer that holds a flag, or put the answer after --',
    ],
    [
      ['f1', 'no', '--fixed'],
      '--fixed takes no words beside it: quote an answer that holds a flag, or put the answer after --',
    ],
    [
      ['f1', 'no', '--issue', '12', 'covers', 'it'],
      '--issue takes no words beside it: quote an answer that holds a flag, or put the answer after --',
    ],
    // The order between the words and the flag is lost: neither is taken for the other.
    [
      ['f1', 'no', '--decided', 'x'],
      '--decided takes no words beside it: quote the reason, or an answer that holds a flag, or put the answer after --',
    ],
    [
      ['f1', '--decided', 'x', 'no'],
      '--decided takes no words beside it: quote the reason, or an answer that holds a flag, or put the answer after --',
    ],
    [
      ['f1', '--decided', 'out', 'of', 'scope'],
      '--decided takes no words beside it: quote the reason, or an answer that holds a flag, or put the answer after --',
    ],
    [['f1', '--decided', ' '], '--decided takes the reason'],
    [['f1', '--issue', 'twelve'], '--issue takes the number of one issue'],
    [['f1', '--issue', '0'], '--issue takes the number of one issue'],
    [['f1', '--fixed', '--issue', '12'], 'give one of --fixed, --issue'],
  ] as const
  // effect/cli's own: its message follows the command's help.
  const PARSER = [
    [[], /Missing required argument: finding/],
    [['f1', '- a list'], /Unrecognized flag: - /],
    [['f1', '--issue'], /--issue/],
    [['f1', '--decided', '- x'], /- x|--decided/],
    [['f1', '--nope'], /--nope/],
  ] as const

  for (const [args, message] of OWN) {
    it.effect(JSON.stringify(args), () =>
      Effect.gen(function* () {
        const w = yield* withNote(true)
        const before = w.ledger.closed.get('feat/1/x')
        const r = yield* lnttReview(['reply', ...args], w)
        assert.deepStrictEqual([r.code, r.out, r.err], [2, '', `lntt review: ${message}`])
        assert.strictEqual(w.ledger.closed.get('feat/1/x'), before)
      }),
    )
  }
  for (const [args, message] of PARSER) {
    it.effect(JSON.stringify(args), () =>
      Effect.gen(function* () {
        const w = yield* withNote(true)
        const before = w.ledger.closed.get('feat/1/x')
        const r = yield* lnttReview(['reply', ...args], w)
        assert.strictEqual(r.code, 2)
        assert.match(r.err, message)
        assert.strictEqual(w.ledger.closed.get('feat/1/x'), before)
      }),
    )
  }
})

describe('lntt review reply: its exit code', () => {
  it.effect('1 while the reviewer keeps the finding, 0 once withdrawn, 1 for one that is not open', () =>
    Effect.gen(function* () {
      const w = reviewWorld()
      Object.assign(w.agent.answers, BLOCKER, { REPLY: 'kept\nstill wrong' })
      yield* w.round()
      const kept = yield* lnttReview(['reply', 'f1', 'no'], w)
      assert.strictEqual(kept.code, 1)
      assert.notInclude(kept.err, 'error:')
      w.agent.answers.REPLY = 'withdrawn\nfair'
      assert.strictEqual((yield* lnttReview(['reply', 'f1', 'line 1 is the point'], w)).code, 0)
      const closed = yield* lnttReview(['reply', 'f1', 'again'], w)
      assert.deepStrictEqual([closed.code, closed.err], [1, 'lntt review: error: no open finding f1 on this branch'])
    }),
  )
})
