import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as TestClock from 'effect/testing/TestClock'
import { BOX, reviewWorld, WARNING } from '../../testing/review-branch.ts'

describe('a round past delivery.review.maxRounds', () => {
  it.effect('the round past it does not start: exit 3, a limit line, what is still open, its event', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.maxRounds = 1
      })
      Object.assign(w.agent.answers, WARNING)
      assert.strictEqual((yield* w.round()).ended, 'open')
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      const calls = w.agent.calls().length
      const r = yield* w.round()
      assert.strictEqual(r.ended, 'limit', r.err)
      assert.match(
        r.err,
        /^lntt review: limit: round 2 would pass delivery\.review\.maxRounds \(1\) on feat\/1\/x; still open: f1 \(warning, confirmed\)$/m,
      )
      assert.match(r.out, /^ {2}f1 warning confirmed a\.ts:1 — w$/m)
      assert.match(r.out, /^lntt review: feat\/1\/x: round 1 of 1, .*, round 2 refused at the limit; /)
      assert.strictEqual(w.agent.calls().length, calls, 'no agent started')
      const { t: _, ...event } = w.events().at(-1) ?? { t: 0 }
      assert.deepStrictEqual(event, {
        type: 'limit',
        round: 2,
        maxRounds: 1,
        allowed: 0,
        open: 1,
        failed: 0,
      })
      assert.strictEqual(w.events().at(-1)?.asked, undefined, 'a branch with no parent sends nothing')
      assert.deepStrictEqual(w.sent(), [])
    })
  })

  it.effect('a branch with a parent sends it what is open, in full, and says how to wait for the answer', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.maxRounds = 1
      })
      w.parent('orchestrator', 326)
      Object.assign(w.agent.answers, WARNING)
      yield* w.round()
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      const r = yield* w.round()
      assert.strictEqual(r.ended, 'limit', r.err)
      const [first] = w.sent()
      assert.ok(first, 'one message to the orchestrator')
      const id = first.path.slice(`${BOX}/to-orchestrator/`.length, -'.md'.length)
      assert.match(id, /^\d{8}-\d{6}-issue-326-review-limit$/)
      assert.include(
        r.err,
        `lntt review: limit: sent ${id} to the orchestrator; wait with: pnpm exec lntt ask --wait ${id}`,
      )
      assert.deepStrictEqual(w.events().at(-1)?.asked, { id, to: 'orchestrator', path: first.path })
      assert.match(first.question.split('\n')[0] ?? '', /^#326 feat\/1\/x: lntt review limit, round 2 would pass/)
      assert.match(first.question, /^- f1 \[warning, confirmed\] a\.ts:1 — w — a$/m)

      // Not answered yet: the next refusal points at the same message, and sends none.
      const again = yield* w.round()
      assert.include(again.err, `limit: already sent ${id} to the orchestrator`)
      assert.strictEqual(w.sent().length, 1)

      // Answered, and a parent on no issue: a new message, whose first line starts with the branch.
      w.mailbox.answers.set(first.path, 'more rounds\n')
      w.parent('orchestrator', null)
      yield* TestClock.adjust('1 second')
      yield* w.round()
      assert.strictEqual(w.sent().length, 2)
      assert.match(w.sent()[1]?.question.split('\n')[0] ?? '', /^feat\/1\/x: lntt review limit, round 2 would pass/)

      // A mailbox that cannot be found has no parent: the limit still stops the round, and sends nothing.
      w.project.noMailbox = true
      const lost = yield* w.round()
      assert.strictEqual(lost.ended, 'limit')
      assert.notInclude(lost.err, 'limit: sent')
      assert.strictEqual(w.sent().length, 2)
    })
  })

  it.effect('the open findings of the ledger are named at the limit, and sent with the others', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.maxRounds = 1
      })
      w.agent.answers.REVIEW = '- [note] a.ts:1 — n — act'
      assert.strictEqual((yield* w.round()).ended, 'open')
      const old = { round: 1, path: 'c.md', line: 2, what: 'old', cited: 'x', reason: 'r' }
      w.putClosed([
        { ...old, id: 'f8', severity: 'warning', outcome: 'accepted' },
        { ...old, id: 'f9', severity: 'blocker', outcome: 'pre-existing' },
      ])
      w.parent('orchestrator', null)
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      const r = yield* w.round()
      assert.strictEqual(r.ended, 'limit')
      assert.include(r.err, 'still open: f1 (note, unverified), f8 (warning, known), f9 (blocker, pre-existing)')
      const text = w.sent()[0]?.question ?? ''
      assert.include(text, '- f1 [note, unverified] a.ts:1 — n — act\n')
      assert.include(text, '- f8 [warning, known] c.md:2 — old\n')
      assert.include(text, '- f9 [blocker, pre-existing] c.md:2 — old')
    })
  })

  it.effect('--plan names the limit; a run with no new commit is not a round and is not stopped', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.maxRounds = 1
      })
      assert.strictEqual((yield* w.round()).ended, 'clean')
      assert.strictEqual((yield* w.round()).ended, 'clean', 'nothing new to read')
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      const plan = yield* w.round({ plan: true })
      assert.strictEqual(plan.ended, 'clean', plan.err)
      assert.match(plan.err, /limit: round 2 would pass delivery\.review\.maxRounds \(1\): it will not start/)
    })
  })
})
