import { assert, describe, it } from '@effect/vitest'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as TestClock from 'effect/testing/TestClock'
import { BLOCKER, reviewWorld, started, WARNING } from '../../testing/review-branch.ts'

describe('a reply to the reviewers', () => {
  it.effect('kept by its reviewer, the finding stays open and reply exits 1', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      Object.assign(w.agent.answers, WARNING)
      yield* w.round()
      w.agent.answers.REPLY = 'kept\nstill wrong'
      const reply = yield* w.reply('f1', 'no')
      assert.strictEqual(reply.ended, 'open')
      assert.strictEqual(JSON.parse(reply.out).withdrawn, false)
      assert.strictEqual(w.state().result.findings[0]?.verdict, 'confirmed')
      assert.deepStrictEqual(w.state().result.findings[0]?.reply, { answer: 'no', withdrawn: false })
    })
  })

  it.effect('withdrawn by its reviewer, resumed in its session: closed in the ledger, the answer its proof', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      Object.assign(w.agent.answers, BLOCKER)
      yield* w.round()
      assert.deepStrictEqual(w.closed(), [], 'a round with a finding open closes nothing yet')
      const session = w.state().result.findings[0]?.foundBy[0]?.session
      w.agent.answers.REPLY = 'withdrawn\nfair'
      const reply = yield* w.reply('f1', 'line 1 is the point')
      assert.strictEqual(reply.ended, 'clean', reply.err)
      assert.strictEqual(w.agent.calls().at(-1), `REPLY sonnet --resume ${session}`)
      assert.deepStrictEqual(
        w.closed().map((c) => [c.id, c.outcome, c.proof]),
        [['f1', 'refuted', 'withdrawn by its reviewers after the answer: line 1 is the point']],
      )
      assert.strictEqual(w.locked(), false)
    })
  })

  it.effect('with two reviewers on a finding, it is withdrawn only when both withdraw it', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.reviewers = {
          decisions: { with: [] },
          tests: { with: [] },
          code: {
            with: [
              { kind: 'claude', model: 'sonnet' },
              { kind: 'claude', model: 'opus' },
            ],
          },
        }
        review.verify = false
      })
      w.agent.answers.REVIEW = WARNING.REVIEW
      yield* w.round()
      assert.strictEqual(w.state().result.findings[0]?.foundBy.length, 2)
      Object.assign(w.agent.answers, { REPLY_sonnet: 'withdrawn\nok', REPLY_opus: 'kept\nno' })
      const reply = yield* w.reply('f1', 'it is fine')
      assert.strictEqual(reply.ended, 'open')
      assert.deepStrictEqual(
        JSON.parse(reply.out).replies.map((x: { withdrawn: boolean }) => x.withdrawn),
        [true, false],
      )
    })
  })

  it.effect(
    'a reply to a finding no reviewer can take up is refused before any agent starts, and frees the lock',
    () => {
      const w = reviewWorld()
      return Effect.gen(function* () {
        Object.assign(w.agent.answers, WARNING)
        yield* w.round()
        const saved = w.state()
        for (const [foundBy, refusal] of [
          [[{ agent: 'claude', session: null }], /f1: cannot resume claude; the person decides on this finding/],
          [[], /f1: no reviewer to answer/],
        ] as const) {
          ;(saved.result.findings[0] as { foundBy: unknown }).foundBy = foundBy
          w.putState(saved)
          w.agent.asked.length = 0
          const r = yield* w.reply('f1', 'no')
          assert.strictEqual(r.ended, 'failed')
          assert.match(r.err, refusal)
          assert.deepStrictEqual(w.agent.calls(), [], 'no agent started')
          assert.strictEqual(w.locked(), false, 'the lock goes with the refusal')
        }
        assert.match((yield* w.reply('f9', 'no')).err, /error: no open finding f9 on this branch/)
      })
    },
  )
})

describe('how a finding that does not block ends', () => {
  const NOTES = '- [note] a.ts:1 — n — a\n- [note] (no anchor) — m — a'

  it.effect(
    'a round with notes open exits 1; each dropped with a reason, the branch is clean with no new round',
    () => {
      const w = reviewWorld()
      return Effect.gen(function* () {
        w.agent.answers.REVIEW = NOTES
        const r = yield* w.round()
        assert.strictEqual(r.ended, 'open', r.err)
        assert.match(r.out, /, not clean; 2 open \(0 blocking\),/)
        assert.deepStrictEqual([w.events().at(-1)?.clean, w.events().at(-1)?.open], [false, 2])
        const first = yield* w.reply('f1', 'the name is\n the API’s')
        assert.deepStrictEqual(
          [first.ended, JSON.parse(first.out)],
          ['clean', { id: 'f1', outcome: 'dropped', reason: 'the name is the API’s' }],
        )
        assert.match((yield* w.reply('f1', 'again')).err, /error: no open finding f1 on this branch/)
        assert.strictEqual((yield* w.reply('f2', 'r')).ended, 'clean')
        assert.deepStrictEqual(w.agent.calls(), ['REVIEW sonnet'], 'no reviewer and no verifier is asked')
        // Nothing new to read: the branch is clean as its findings ended.
        w.agent.answers.REVIEW = 'no findings'
        const again = yield* w.round()
        assert.strictEqual(again.ended, 'clean', again.err)
        assert.match(again.out, /, clean; 0 open, /)
      })
    },
  )

  it.effect('--fixed: refused with no commit since; then not clean until a round reads the commit', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.agent.answers.REVIEW = NOTES.split('\n')[0] as string
      yield* w.round()
      const early = yield* w.reply('f1', { kind: 'fixed' })
      assert.strictEqual(early.ended, 'failed')
      assert.match(early.err, /error: f1: no commit since the round that found it/)
      const fix = w.repo.commit({ 'a.ts': 'export const a = 3' })
      const fixed = yield* w.reply('f1', { kind: 'fixed' })
      assert.deepStrictEqual(
        [fixed.ended, JSON.parse(fixed.out)],
        ['clean', { id: 'f1', outcome: 'fixed', commit: fix }],
      )
      assert.strictEqual(w.state().unread, fix)
      w.agent.answers.REVIEW = 'no findings'
      w.agent.fails.add('REVIEW')
      const failed = yield* w.round()
      assert.strictEqual(failed.ended, 'open')
      assert.strictEqual(w.state().unread, fix, 'a round that failed has not read it')
      assert.include(failed.out, `not clean, no round has read the fix in ${fix}; 0 open`)
      w.agent.fails.clear()
      const read = yield* w.round()
      assert.strictEqual(read.ended, 'clean', read.err)
      assert.strictEqual(w.state().unread, undefined)
    })
  })

  it.effect('--fixed in a commit a round has already read ends the finding at once', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.agent.answers.REVIEW = NOTES.split('\n')[0] as string
      yield* w.round()
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      w.agent.answers.REVIEW = 'no findings'
      assert.strictEqual((yield* w.round()).ended, 'open', 'the note is still open')
      assert.strictEqual((yield* w.reply('f1', { kind: 'fixed' })).ended, 'clean')
      assert.strictEqual(w.state().unread, undefined)
    })
  })

  it.effect('a fix in a commit with no file to read stays unread until a round reads one', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.agent.answers.REVIEW = NOTES.split('\n')[0] as string
      yield* w.round()
      const empty = w.repo.commit({})
      assert.strictEqual((yield* w.reply('f1', { kind: 'fixed' })).ended, 'clean')
      const calls = w.agent.calls().length
      assert.strictEqual((yield* w.round()).ended, 'open')
      assert.strictEqual(w.agent.calls().length, calls, 'no reviewer had anything to read')
      assert.strictEqual(w.state().unread, empty)
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      w.agent.answers.REVIEW = 'no findings'
      assert.strictEqual((yield* w.round()).ended, 'clean')
      assert.strictEqual(w.state().unread, undefined)
    })
  })

  it.effect('--issue ends it with the issue, read on GitHub first; a number that names none changes nothing', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.agent.answers.REVIEW = NOTES
      yield* w.round()
      const refusals: [Partial<typeof w.issues>, RegExp][] = [
        [{ numbers: {} }, /error: no issue #12 in this repository$/m],
        [
          { down: 'error connecting to api.github.com' },
          /error: GitHub could not be asked whether issue #12 exists \(error connecting to api\.github\.com\): nothing closed$/m,
        ],
        [{ down: '' }, /error: GitHub could not be asked whether issue #12 exists: nothing closed$/m],
        [{ down: null, numbers: { 12: 'pull request' } }, /error: #12 is a pull request, not an issue$/m],
      ]
      for (const [answer, refusal] of refusals) {
        Object.assign(w.issues, answer)
        const r = yield* w.reply('f1', { kind: 'issue', issue: 12 })
        assert.strictEqual(r.ended, 'failed')
        assert.match(r.err, refusal)
        assert.deepStrictEqual(w.closed(), [])
      }
      w.issues.numbers = { 12: 'issue' }
      const r = yield* w.reply('f1', { kind: 'issue', issue: 12 })
      assert.deepStrictEqual([r.ended, JSON.parse(r.out)], ['clean', { id: 'f1', outcome: 'followed-up', issue: 12 }])
      assert.deepStrictEqual(w.issues.asked, [12, 12, 12, 12, 12])
      assert.strictEqual(w.closed()[0]?.issue, 12)
    })
  })

  it.effect('a blocking finding: --fixed is refused, --decided ends it as a person’s decision', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      Object.assign(w.agent.answers, BLOCKER)
      yield* w.round()
      const fixed = yield* w.reply('f1', { kind: 'fixed' })
      assert.match(fixed.err, /error: f1 is a blocking blocker: the next round says whether it is fixed/)
      const calls = w.agent.calls().length
      const decided = yield* w.reply('f1', { kind: 'decided', reason: 'accepted for now' })
      assert.strictEqual(decided.ended, 'clean', decided.err)
      assert.deepStrictEqual(JSON.parse(decided.out), {
        id: 'f1',
        outcome: 'dropped',
        reason: 'accepted for now',
        decided: true,
      })
      assert.strictEqual(w.agent.calls().length, calls, 'no reviewer is asked')
      assert.strictEqual((yield* w.round()).ended, 'clean')
    })
  })

  it.effect('a ledger an older lntt wrote: its accepted and pre-existing entries are open, and end by a reply', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      yield* w.round()
      const old = { round: 1, severity: 'note', path: 'c.md', line: 2, what: 'old', cited: 'x' }
      w.putClosed([
        { ...old, id: 'f1', outcome: 'accepted', reason: 'a note' },
        { ...old, id: 'f2', severity: 'blocker', outcome: 'pre-existing', reason: 'on a line' },
      ])
      const open = yield* w.round()
      assert.strictEqual(open.ended, 'open')
      assert.match(open.out, /, not clean; 2 open \(0 blocking, 1 pre-existing\), 0 replied, 0 closed/)
      assert.match(open.out, /^ {2}f1 note c\.md:2 — old\n {2}pre-existing f2 blocker c\.md:2 — old$/m)
      assert.strictEqual((yield* w.reply('f1', 'no effect')).ended, 'clean')
      assert.strictEqual((yield* w.reply('f2', 'out of date on purpose')).ended, 'clean')
      assert.deepStrictEqual(
        w.closed().map((c) => [c.id, c.outcome, c.preexisting ?? false]),
        [
          ['f1', 'dropped', false],
          ['f2', 'dropped', true],
        ],
      )
      assert.strictEqual((yield* w.round()).ended, 'clean')
    })
  })
})

describe('a reply stopped', () => {
  it.effect('a reply stops at the round deadline too', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      Object.assign(w.agent.answers, WARNING)
      yield* w.round()
      w.withConfig((review) => {
        review.roundTimeoutMinutes = 1
      })
      w.agent.minutes.REPLY_sonnet = 5
      const fiber = yield* Effect.forkChild(w.reply('f1', 'no'))
      yield* started(w, 3)
      yield* TestClock.adjust(Duration.minutes(1))
      const r = yield* Fiber.join(fiber)
      assert.strictEqual(r.ended, 'open', r.err)
      assert.match(r.out, /the round took longer than 1 minutes/)
      assert.deepStrictEqual(w.agent.released(), ['REPLY sonnet'])
    })
  })
})
