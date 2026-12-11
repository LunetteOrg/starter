import { assert, describe, it } from '@effect/vitest'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as TestClock from 'effect/testing/TestClock'
import { BLOCKER, BRANCH, reviewWorld, SELF, started, WARNING } from '../../testing/review-branch.ts'
import { TEMPLATES } from '../../testing/templates.ts'
import { lockPath } from '../../worktree/domain/holder.ts'
import { savedAt } from '../adapters/ledger-memory.ts'

describe('a round', () => {
  it.effect(
    'a clean round: exit 0, the commit it reviews on its first line, its summary on stdout, the head saved as reviewed',
    () => {
      const w = reviewWorld()
      return Effect.gen(function* () {
        const r = yield* w.round()
        assert.strictEqual(r.ended, 'clean', r.err)
        assert.match(r.out, /^lntt review: feat\/1\/x: round 1 of 4, reviewed c2, clean; 0 open, 0 replied, 0 closed/)
        assert.strictEqual(
          r.err.split('\n')[0],
          'lntt review: reviewing c2 change (feat/1/x)',
          'the commit it reviews, first',
        )
        assert.match(r.err, /the diff goes to: anthropic \(claude\)/)
        assert.strictEqual(w.state().reviewed, 'c2')
        assert.deepStrictEqual(w.agent.calls(), ['REVIEW sonnet'])
        assert.strictEqual(w.locked(), false, 'the lock goes with the round')
      })
    },
  )

  it.effect("a round and a reply that cannot read lntt's prompt texts fail with that line, exit 1", () => {
    const w = reviewWorld()
    Object.assign(w.agent.answers, BLOCKER)
    return Effect.gen(function* () {
      w.project.texts = new Error('agents/review/reply.md cannot be read')
      const round = yield* w.round()
      assert.strictEqual(round.ended, 'failed')
      assert.match(round.err, /^lntt review: error: agents\/review\/reply\.md cannot be read$/m)
      assert.deepStrictEqual(w.agent.calls(), [])
      assert.strictEqual(w.locked(), false)
      assert.strictEqual(w.ledger.states.has(BRANCH), false)
      w.project.texts = TEMPLATES
      yield* w.round()
      const calls = w.agent.calls().length
      w.project.texts = new Error('agents/review/reply.md cannot be read')
      const reply = yield* w.reply('f1', 'wrong')
      assert.strictEqual(reply.ended, 'failed')
      assert.match(reply.err, /^lntt review: error: agents\/review\/reply\.md cannot be read$/m)
      assert.strictEqual(w.agent.calls().length, calls, 'no agent is asked')
      assert.strictEqual(w.locked(), false)
    })
  })

  it.effect(
    'refused: a configuration that does not validate, a dirty tree, a detached HEAD; each an error line and event',
    () => {
      const w = reviewWorld()
      return Effect.gen(function* () {
        w.config.invalid = 'delivery.review.timeoutMinutes must be >= 1'
        const bad = yield* w.round()
        assert.strictEqual(bad.ended, 'failed')
        assert.match(bad.err, /^lntt review: error: [\s\S]*timeoutMinutes must be >= 1/m)
        assert.strictEqual(w.ledger.states.has(BRANCH), false, 'no round on the defaults')
        w.config.invalid = null

        w.repo.dirty = ' M a.ts'
        const dirty = yield* w.round()
        assert.strictEqual(dirty.ended, 'failed')
        assert.match(dirty.err, /^lntt review: error: the working tree has uncommitted changes/m)
        assert.deepStrictEqual(
          w.events().map((e) => e.type),
          ['error'],
          'a round that cannot start leaves an error event for the band, in a file of its own',
        )
        w.repo.dirty = ''

        w.repo.detach()
        assert.match((yield* w.round()).err, /HEAD is detached/)
        assert.strictEqual(w.locked(), false)
      })
    },
  )

  it.effect('--plan prints the plan and what cannot start, takes no lock and starts nothing', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.reviewers = {
          ...(review.reviewers as object),
          code: {
            with: [
              { kind: 'claude', model: 'sonnet' },
              { kind: 'opencode', model: 'x/y' },
            ],
          },
        }
      })
      w.agent.cannotStart('opencode x/y: opencode is not on the PATH')
      const plan = yield* w.round({ plan: true })
      assert.strictEqual(plan.ended, 'clean', plan.err)
      assert.match(plan.err, /round 1, first round: c1\.\.c2, 1 files\n {2}code: claude sonnet, opencode x\/y/)
      assert.match(plan.err, /cannot start opencode x\/y: opencode is not on the PATH/)
      assert.deepStrictEqual(w.agent.calls(), [])
      assert.strictEqual(w.progress.events, null, 'no progress file')
      const real = yield* w.round()
      assert.strictEqual(real.ended, 'failed', 'a real round refuses')
      assert.match(real.err, /error: cannot start opencode x\/y/)
    })
  })

  it.effect(
    'a delivery.review the schema accepts with a lens no one ships and no brief is refused at the round',
    () => {
      const w = reviewWorld()
      return Effect.gen(function* () {
        w.config.data = {
          delivery: { review: { reviewers: { custom: { with: [{ kind: 'claude', model: 'sonnet' }] } } } },
        }
        const run = yield* w.round()
        assert.strictEqual(run.ended, 'failed')
        assert.match(
          run.err,
          /^lntt review: error: delivery\.review\.reviewers\.custom needs a brief: no lens custom ships$/m,
        )
        assert.strictEqual(w.ledger.states.has(BRANCH), false)
      })
    },
  )

  it.effect('a place of the state store that cannot be resolved is an error line, exit 1', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.ledger.fails = "the operator profile's review.stateDir must be an absolute path or start with ~: relative/dir"
      const run = yield* w.round()
      assert.strictEqual(run.ended, 'failed')
      assert.match(
        run.err,
        /^lntt review: error: the operator profile's review\.stateDir must be an absolute path or start with ~: relative\/dir$/m,
      )
    })
  })

  it.effect('--plan: an error leaves the progress file of the last round alone', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      yield* w.round()
      const before = structuredClone(w.progress.events)
      w.config.invalid = 'delivery.review.timeoutMinutes must be >= 1'
      assert.strictEqual((yield* w.round({ plan: true })).ended, 'failed')
      assert.deepStrictEqual(w.progress.events, before)
    })
  })

  it.effect('the progress goes to stderr with tokens, and to the progress file in order, with its pid', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      Object.assign(w.agent.answers, BLOCKER)
      const r = yield* w.round()
      assert.strictEqual(r.ended, 'open')
      assert.match(r.err, /lntt review: done code · claude sonnet in \d+s \(1\.5k tokens\)/)
      assert.match(
        r.err,
        /round 1 done in \d+s: 1 findings, 0 refuted, 0 failed, 0 partial, 0 skipped, 0 closed, 3k tokens/,
      )
      const events = w.events()
      assert.deepStrictEqual(
        events.map((e) => [e.type, e.phase ?? e.round ?? '', e.total ?? e.outcome ?? '']),
        [
          ['round', 1, ''],
          ['phase', 'reviewers', 1],
          ['start', 'reviewers', ''],
          ['end', 'reviewers', 'done'],
          ['phase', 'verify', 1],
          ['start', 'verify', ''],
          ['end', 'verify', 'done'],
          ['done', 1, ''],
        ],
      )
      assert.ok(events.every((e) => typeof e.t === 'number'))
      assert.strictEqual(events[0]?.pid, SELF)
      assert.strictEqual(events.at(-1)?.tokens, 3000)
      assert.strictEqual(events[3]?.tokens, 1500)
    })
  })

  it.effect('the progress names the Claude Code session that started the round, or none', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      for (const [id, expected] of [
        ['session-1', 'session-1'],
        [undefined, null],
        ['', null],
      ] as const) {
        w.project.env = id === undefined ? {} : { CLAUDE_CODE_SESSION_ID: id }
        yield* w.round()
        assert.strictEqual(w.events()[0]?.session, expected)
      }
    })
  })

  it.effect('the machine is kept awake by a round that asks its agents, and not by a plan', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      yield* w.round({ plan: true })
      assert.strictEqual(w.awake.asked, 0)
      yield* w.round()
      assert.strictEqual(w.awake.asked, 1)
    })
  })

  it.effect('a reviewer that fails: exit 1, listed in failed, and the range is read again next time', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.agent.fails.add('REVIEW')
      const r = yield* w.round()
      assert.strictEqual(r.ended, 'open')
      assert.match(r.err, /^lntt review: failed code · claude sonnet in \d+s: claude exited 1: boom$/m)
      assert.match(w.state().result.failed[0]?.error ?? '', /claude exited 1: boom/)
      assert.strictEqual(w.state().reviewed, null)
      w.agent.fails.clear()
      assert.match((yield* w.round()).err, /round 2, no round read the whole branch/)
    })
  })

  it.effect('every round reads the vendored paths as the merge base marks them, not as the branch does', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      assert.strictEqual((yield* w.round()).ended, 'clean')
      w.repo.commit({ '.gitattributes': '* linguist-vendored\n', 'a.ts': 'export const a = 3' })
      w.repo.reads.length = 0
      assert.strictEqual((yield* w.round()).ended, 'clean')
      assert.deepStrictEqual(w.repo.reads, [
        ['files', 'c2..c3', 'c1'],
        ['diff', 'c2..c3', 'c1'],
        ['written', 'c1..c3', 'c1'],
      ])
    })
  })

  it.effect('a later round that fails keeps the commit the last good round read', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      assert.strictEqual((yield* w.round()).ended, 'clean')
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      w.agent.fails.add('REVIEW')
      assert.strictEqual((yield* w.round()).ended, 'open')
      assert.strictEqual(w.state().reviewed, 'c2')
    })
  })

  it.effect('a round that fails on another branch than the saved one keeps no reviewed commit', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      assert.strictEqual((yield* w.round()).ended, 'clean')
      w.repo.switch('feat/2/y', true)
      w.repo.commit({ 'a.ts': 'export const a = 9' })
      w.agent.fails.add('REVIEW')
      yield* w.round()
      assert.deepStrictEqual([w.state('feat/2/y').branch, w.state('feat/2/y').reviewed], ['feat/2/y', null])
    })
  })

  it.effect('a branch that changes while the round runs makes the round fail', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.agent.during = () => {
        w.repo.dirty = ' M a.ts'
      }
      const r = yield* w.round()
      assert.strictEqual(r.ended, 'open')
      assert.match(w.state().result.failed.at(-1)?.error ?? '', /the branch moved from c2 during the round/)
    })
  })

  it.effect('an empty delta on a new branch saves round 1, and the branch reviewed before it keeps its round', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      assert.strictEqual((yield* w.round()).ended, 'clean')
      w.repo.commit({ 'a.ts': 'export const a = 5' })
      assert.strictEqual((yield* w.round()).ended, 'clean')
      assert.strictEqual(w.state().round, 2)
      w.repo.switch('main')
      w.repo.switch('feat/3/z', true)
      assert.strictEqual((yield* w.round()).ended, 'clean')
      assert.strictEqual(w.events()[0]?.files, 0, 'the delta was empty')
      const own = w.state('feat/3/z')
      assert.deepStrictEqual([own.branch, own.round, own.rounds], ['feat/3/z', 1, []])
      assert.strictEqual(w.state().round, 2, 'the branch reviewed before keeps its round')
    })
  })

  it.effect("an empty delta on the branch's own state keeps its round and its costs", () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      assert.strictEqual((yield* w.round()).ended, 'clean')
      w.repo.commit({ 'a.ts': 'export const a = 5' })
      assert.strictEqual((yield* w.round()).ended, 'clean')
      w.repo.commit({}, 'empty')
      assert.strictEqual((yield* w.round()).ended, 'clean')
      assert.strictEqual(w.events()[0]?.files, 0, 'the delta was empty')
      assert.deepStrictEqual([w.state().round, w.state().rounds?.length], [2, 2])
    })
  })

  it.effect('a machine that cannot be kept awake fails the round before any agent starts', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.awake.fails = 'caffeinate: permission denied'
      const denied = yield* w.round()
      assert.strictEqual(denied.ended, 'failed')
      assert.match(denied.err, /^lntt review: error: caffeinate: permission denied$/m)
      assert.deepStrictEqual(w.agent.calls(), [])
    })
  })

  it.effect('each agent is shown as a subagent of the session, from the top of the working tree', () => {
    const w = reviewWorld()
    w.subagents.shown = true
    return Effect.gen(function* () {
      yield* w.round()
      const id = `lntt-review-${SELF}-reviewers-0`
      assert.deepStrictEqual(w.subagents.heard, [
        'open /repo',
        `start ${id} code · claude sonnet`,
        `stop ${id} answered`,
        'close',
      ])
    })
  })

  it.effect('a reviewed commit no longer in the branch (a rebase dropped it): the round reads the whole branch', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      assert.strictEqual((yield* w.round()).ended, 'clean')
      w.putState({ ...w.state(), reviewed: 'c99' })
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      const r = yield* w.round()
      assert.match(r.err, /round 2, c99 is no longer in the branch: the whole branch: c1\.\.c3, 1 files/)
    })
  })

  it.effect('a lens named after an area of lntt check reads its results; an empty delta runs no check', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.reviewers = {
          decisions: { with: [{ kind: 'claude', model: 'haiku' }] },
          tests: { with: [] },
          code: { with: [] },
        }
      })
      w.project.checks = { decisions: '[{"check":"decisions/index","status":"FAIL","marker":"CHECKED"}]' }
      const r = yield* w.round({ plan: true })
      assert.match(r.err, /before the reviewers: lntt check decisions/)
      assert.strictEqual(w.checked.length, 0, 'a plan runs no check')
      assert.strictEqual((yield* w.round()).ended, 'clean')
      assert.strictEqual(w.checked.length, 1)
      assert.deepStrictEqual(w.checked, [['decisions']], 'only the lenses named after an area')
      assert.match(w.agent.asked[0]?.prompt ?? '', /CHECKED/, 'the reviewer reads the results')
      w.repo.commit({}, 'empty')
      yield* w.round()
      assert.strictEqual(w.checked.length, 1, 'an empty delta runs no check')
    })
  })

  it.effect('an optional reviewer that fails is reported as skipped and the round can be clean', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.reviewers = {
          decisions: { with: [] },
          tests: { with: [] },
          code: {
            with: [
              { kind: 'claude', model: 'sonnet' },
              { kind: 'claude', model: 'opus', optional: true },
            ],
          },
        }
        review.verify = false
      })
      w.agent.fails.add('REVIEW_opus')
      const r = yield* w.round()
      assert.strictEqual(r.ended, 'clean', r.err)
      assert.strictEqual(w.state().result.skipped[0]?.agent, 'claude opus')
      assert.strictEqual(w.state().reviewed, 'c2', 'the next round reads only what comes after')
      assert.match(r.err, /lntt review: skipped code · claude opus/)
      assert.notMatch(r.err, /lntt review: failed/)
      assert.deepStrictEqual(
        w
          .events()
          .filter((e) => e.type === 'start')
          .map((e) => [e.label, e.optional]),
        [
          ['code · claude sonnet', false],
          ['code · claude opus', true],
        ],
      )
    })
  })
})

describe('the base a round compares the branch with', () => {
  it.effect('the one given, unsaid; with none, the project’s, named on its line', () => {
    const w = reviewWorld()
    w.repo.base = { ref: 'main', said: 'base origin/main: the default branch (no delivery.candidate)' }
    return Effect.gen(function* () {
      assert.notInclude((yield* w.round({ plan: true })).err, 'lntt review: base ')
      const r = yield* w.round({ base: undefined })
      assert.strictEqual(r.ended, 'clean', r.err)
      assert.strictEqual(
        r.err.split('\n')[1],
        'lntt review: base origin/main: the default branch (no delivery.candidate)',
      )
    })
  })

  it.effect('one that names nothing, or a project with none: an error line, no round', () => {
    const w = reviewWorld()
    w.repo.base = { fails: 'no origin/main in this clone' }
    return Effect.gen(function* () {
      for (const [base, line] of [
        ['nowhere', /^lntt review: error: no nowhere to compare the branch with$/m],
        [undefined, /^lntt review: error: no origin\/main in this clone$/m],
      ] as const) {
        const r = yield* w.round({ base })
        assert.strictEqual(r.ended, 'failed')
        assert.match(r.err, line)
      }
      assert.deepStrictEqual(w.agent.calls(), [], 'no agent asked')
      assert.strictEqual(w.ledger.states.has(BRANCH), false)
    })
  })
})

describe('the working tree the reviewers read', () => {
  it.effect("a lens's brief and a finding's line are read from the working tree", () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.repo.commit({ 'docs/story.md': 'Tell the story of the change.' })
      w.withConfig((review) => {
        review.reviewers = {
          ...(review.reviewers as object),
          code: { with: [] },
          story: { brief: 'docs/story.md', with: [{ kind: 'claude', model: 'haiku' }] },
        }
      })
      w.agent.answers.REVIEW_haiku = [
        '- [warning] a.ts:1 — w — a',
        '- [warning] a.ts:9 — past the end — a',
        '- [warning] a.ts/x.ts:1 — under a file — a',
        '- [warning] ../out.ts:1 — outside the root — a',
      ].join('\n')
      w.agent.answers.VERIFY = 'confirmed\np'
      yield* w.round()
      assert.match(w.agent.asked[0]?.prompt ?? '', /Tell the story of the change\./)
      const state = w.state()
      assert.deepStrictEqual(
        state.result.findings.map((f) => [f.path, f.line, f.cited]),
        [
          ['../out.ts', 1, undefined],
          ['a.ts', 1, 'export const a = 2'],
          ['a.ts/x.ts', 1, undefined],
        ],
      )
      assert.deepStrictEqual(
        state.result.refuted.map((f) => f.proofs[0]?.proof),
        ['a.ts:9: no line 9: the file has 1 line'],
      )
    })
  })
})

describe('the findings a round closes', () => {
  it.effect('a round that failed, or an empty delta, closes nothing', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.agent.answers.REVIEW = '- [warning] a.ts:1 — w — a'
      w.agent.fails.add('VERIFY')
      assert.strictEqual((yield* w.round()).ended, 'open')
      assert.strictEqual(w.ledger.closed.get(BRANCH), undefined, 'a failed verifier: nothing closed')
      w.agent.fails.clear()
      Object.assign(w.agent.answers, { REVIEW: 'no findings', VERIFY: 'refuted\nno' })
      assert.strictEqual((yield* w.round()).ended, 'clean')
      assert.deepStrictEqual(
        w.closed().map((c) => [c.id, c.severity, c.outcome]),
        [['f1', 'warning', 'fixed']],
        'the warning the failed round left',
      )
      const before = w.ledger.closed.get(BRANCH)
      assert.strictEqual((yield* w.round()).ended, 'clean')
      assert.strictEqual(w.ledger.closed.get(BRANCH), before, 'an empty delta')
    })
  })

  it.effect('a ledger that names another branch is none; one that cannot be read is said and replaced', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.ledger.closed.set(BRANCH, JSON.stringify({ branch: 'feat/2/y', closed: [{ id: 'f1' }] }))
      Object.assign(w.agent.answers, { REVIEW: WARNING.REVIEW, VERIFY: 'refuted\nno' })
      assert.strictEqual((yield* w.round()).ended, 'clean')
      assert.deepStrictEqual(w.state().result.closed, [])
      assert.strictEqual(JSON.parse(w.ledger.closed.get(BRANCH) ?? '').branch, BRANCH)
      for (const [i, text] of ['{"branch": "feat/1/x", "clo', '{"branch": "feat/1/x"}'].entries()) {
        w.ledger.closed.set(BRANCH, text)
        w.repo.commit({ 'a.ts': `export const a = ${3 + i}` })
        const r = yield* w.round()
        assert.strictEqual(r.ended, 'clean', r.err)
        assert.match(r.err, /^lntt review: closed of feat\/1\/x cannot be read: the branch starts a new ledger$/m)
      }
    })
  })

  it.effect('past delivery.review.warningRounds a confirmed warning stays open, and the author ends it', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.warningRounds = 1
      })
      Object.assign(w.agent.answers, WARNING)
      const first = yield* w.round()
      assert.strictEqual(first.ended, 'open', 'round 1: a warning blocks')
      assert.notMatch(first.err, /past delivery\.review\.warningRounds/)
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      const second = yield* w.round()
      assert.strictEqual(second.ended, 'open', 'open, so not clean')
      assert.deepStrictEqual(w.state().result.blocking, ['blocker'])
      assert.match(second.err, /round 2 is past delivery\.review\.warningRounds \(1\): only blockers block/)
      assert.deepStrictEqual(w.closed(), [])
      const calls = w.agent.calls().length
      assert.strictEqual((yield* w.reply('f1', 'no caller passes it')).ended, 'clean')
      assert.strictEqual(w.agent.calls().length, calls, 'no reviewer is asked')
      assert.deepStrictEqual(
        w.closed().map((c) => [c.id, c.outcome, c.reason]),
        [['f1', 'dropped', 'no caller passes it']],
      )
      w.repo.commit({ 'a.ts': 'export const a = 4' })
      Object.assign(w.agent.answers, BLOCKER)
      const blockers = yield* w.round()
      assert.strictEqual(blockers.ended, 'open', 'a blocker blocks past warningRounds too')
      assert.notMatch(blockers.err, /past delivery\.review\.warningRounds/)
    })
  })

  it.effect('a warningRounds not below maxRounds is said in the plan, and at the start of a round', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.withConfig((review) => Object.assign(review, { maxRounds: 2, warningRounds: 2 }))
      const warning =
        /^ {2}warning: delivery\.review\.warningRounds \(2\) is not below delivery\.review\.maxRounds \(2\)/m
      assert.match((yield* w.round({ plan: true })).err, warning)
      assert.match((yield* w.round()).err, warning)
    })
  })
})

describe('a round, its lock and its errors', () => {
  it.effect('a round is refused while another command holds the lock, which it leaves with its progress', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      yield* w.round()
      const progress = structuredClone(w.progress.events)
      w.hold('999 lntt review reply')
      // The holder is alive: Pids sees only SELF, so a fresh lock gives it the doubt.
      const r = yield* w.round()
      assert.strictEqual(r.ended, 'failed')
      assert.match(r.err, /^lntt review: error: lntt review reply is already running in this worktree \(pid 999\)$/m)
      assert.strictEqual(w.locks.files.get(lockPath('/repo/.git'))?.text, '999 lntt review reply')
      assert.deepStrictEqual(w.progress.events, progress, "the holder's progress file is left alone")
    })
  })

  it.effect('a state file that names another branch is an error, reported with its event', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.putState({ branch: 'feat/2/y', round: 1 })
      const r = yield* w.round()
      assert.strictEqual(r.ended, 'failed')
      assert.match(
        r.err,
        /^lntt review: error: state of feat\/1\/x cannot be read: pnpm exec lntt review status --clear removes it$/m,
      )
      assert.deepStrictEqual(
        w.events().map((e) => [e.type, e.message]),
        [['error', `${savedAt('state', BRANCH)} cannot be read: pnpm exec lntt review status --clear removes it`]],
      )
    })
  })

  it.effect('a defect writes its error line and event, frees the lock, and reaches the runner', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.project.defect = true
      const ending = yield* Effect.exit(w.round())
      assert.ok(ending._tag === 'Failure', 'the defect reaches the runner')
      assert.strictEqual(w.events().at(-1)?.type, 'error')
      assert.strictEqual(w.locked(), false)
    })
  })
})

describe('the agents of a round stopped: a deadline, a grace, an interrupt', () => {
  it.effect('a round past roundTimeoutMinutes stops its agents and fails', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.roundTimeoutMinutes = 60
        review.timeoutMinutes = 180
        review.verify = false
      })
      w.agent.minutes.sonnet = 120
      const fiber = yield* Effect.forkChild(w.round())
      yield* started(w, 1)
      yield* TestClock.adjust(Duration.minutes(60))
      const r = yield* Fiber.join(fiber)
      assert.strictEqual(r.ended, 'open', r.err)
      assert.strictEqual(w.state().result.failed[0]?.error, 'the round took longer than 60 minutes')
      assert.deepStrictEqual(w.agent.released(), ['REVIEW sonnet'])
      assert.strictEqual(w.locked(), false)
    })
  })

  it.effect('the deadline is the whole round: the verifiers have what the reviewers left of it', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.roundTimeoutMinutes = 60
        review.timeoutMinutes = 180
      })
      Object.assign(w.agent.answers, BLOCKER)
      w.agent.minutes.REVIEW_sonnet = 40
      w.agent.minutes.VERIFY_opus = 40
      const fiber = yield* Effect.forkChild(w.round())
      yield* started(w, 1)
      yield* TestClock.adjust(Duration.minutes(40))
      yield* started(w, 2)
      yield* TestClock.adjust(Duration.minutes(20))
      const r = yield* Fiber.join(fiber)
      assert.strictEqual(r.ended, 'open', r.err)
      assert.deepStrictEqual(w.state().result.failed, [
        { lens: 'verify f1', agent: 'claude opus', error: 'the round took longer than 60 minutes' },
      ])
      assert.deepStrictEqual(w.agent.released(), ['VERIFY opus'])
    })
  })

  it.effect('an optional agent still running a grace after the others answered is stopped, not awaited', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.reviewers = {
          ...(review.reviewers as object),
          code: {
            with: [
              { kind: 'claude', model: 'sonnet' },
              { kind: 'claude', model: 'opus', optional: true },
            ],
          },
        }
        review.verify = false
        review.optionalGraceMinutes = 2
      })
      w.agent.minutes.opus = 30
      const fiber = yield* Effect.forkChild(w.round())
      yield* started(w, 2)
      yield* TestClock.adjust(Duration.minutes(2))
      const r = yield* Fiber.join(fiber)
      assert.strictEqual(r.ended, 'clean', r.err)
      assert.deepStrictEqual(w.state().result.skipped, [
        { lens: 'code', agent: 'claude opus', error: 'stopped: the other agents answered 120s before' },
      ])
      assert.deepStrictEqual(w.agent.released(), ['REVIEW opus'])
    })
  })

  it.effect(
    'an interrupt releases the running agents, then the lock, and the agents waiting for a slot never start',
    () => {
      const w = reviewWorld()
      return Effect.gen(function* () {
        w.withConfig((review) => {
          review.reviewers = {
            ...(review.reviewers as object),
            code: {
              with: [
                { kind: 'claude', model: 'sonnet' },
                { kind: 'claude', model: 'opus' },
              ],
            },
          }
          review.verify = false
          review.perProvider = 1
        })
        w.agent.minutes.sonnet = 30
        w.agent.minutes.opus = 30
        const fiber = yield* Effect.forkChild(w.round())
        yield* started(w, 1)
        assert.strictEqual(w.locked(), true)
        const exit = yield* Fiber.interrupt(fiber).pipe(Effect.andThen(Fiber.await(fiber)))
        assert.isTrue(Exit.hasInterrupts(exit))
        assert.deepStrictEqual(w.agent.calls(), ['REVIEW sonnet'], 'the one waiting for the slot never started')
        assert.deepStrictEqual(w.agent.released(), ['REVIEW sonnet'])
        assert.strictEqual(w.locked(), false, 'the lock goes once the agents are released')
      })
    },
  )
})
