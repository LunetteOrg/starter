import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as TestClock from 'effect/testing/TestClock'
import { branchRules } from '../../branch/domain/convention.ts'
import { memoryFileSystem } from '../../testing/file-system.ts'
import { DIR, mailboxWorld, recordStarted, startedBy } from '../../testing/messages.ts'
import { MailboxFilesAt } from '../adapters/files.ts'
import { CheckedOutMemory, MailboxMemory, mailboxState } from '../adapters/memory.ts'
import { START_GRACE_MS, type Worktree } from '../domain/rules.ts'
import { MailboxFailed } from '../ports/mailbox.ts'
import { askAtLimit, liveChildren, reportsTo } from './started.ts'

// Local time, as `date +%Y%m%d-%H%M%S` writes it in the files already in use.
const AT = new Date('2026-10-17T10:15:00').getTime()
const RULES = branchRules({})
const world = (worktrees: Worktree[] = [], here: string | null = null) => mailboxWorld({ worktrees, here })

// A mailbox that cannot be found, saying why.
const failing = (message: string) => {
  const fs = memoryFileSystem()
  return Layer.mergeAll(
    MailboxFilesAt(new MailboxFailed({ message })).pipe(Layer.provide(fs.layer)),
    CheckedOutMemory({ worktrees: [] }),
  )
}

const rules = Effect.succeed(RULES)
const at = (branch: string): Worktree => ({ path: `/w/${branch.replace(/\//g, '-')}`, branch })

describe('liveChildren', () => {
  it.effect('a marker not alive whose age cannot be told is not live, and is left where it is', () => {
    const state = mailboxState()
    state.markers.set('feat/1/a', { marker: { branch: 'feat/1/a', issue: 1, to: 'orchestrator' }, at: null })
    return Effect.gen(function* () {
      yield* TestClock.setTime(AT)
      assert.deepStrictEqual(yield* liveChildren({ to: 'orchestrator' }, rules), [])
      assert.deepStrictEqual([...state.markers.keys()], ['feat/1/a'])
    }).pipe(Effect.provide(Layer.mergeAll(MailboxMemory(DIR, state), CheckedOutMemory({ worktrees: [] }))))
  })

  it.effect('a child whose worktree is detached at a commit is alive by the folder it was started in', () => {
    const state = mailboxState()
    const marker = { branch: 'feat/1/a', issue: 1, to: 'orchestrator' as const, worktree: '/w/a' }
    state.markers.set('feat/1/a', { marker, at: 0 })
    return Effect.gen(function* () {
      yield* TestClock.setTime(AT)
      assert.deepStrictEqual(yield* liveChildren({ to: 'orchestrator' }, rules), [marker])
    }).pipe(
      Effect.provide(
        Layer.mergeAll(MailboxMemory(DIR, state), CheckedOutMemory({ worktrees: [{ path: '/w/a', branch: null }] })),
      ),
    )
  })

  it.effect(
    'a marker younger than a minute is a start in progress: live and never cleared; at exactly the grace it goes',
    () => {
      const w = world()
      return Effect.gen(function* () {
        yield* TestClock.setTime(AT)
        yield* recordStarted({ branch: 'feat/1/a', issue: 1, to: 'orchestrator' })
        const live = Effect.map(liveChildren({ to: 'orchestrator' }, rules), (list) => list.map((m) => m.branch))
        assert.deepStrictEqual(yield* live, ['feat/1/a'])
        yield* TestClock.adjust(START_GRACE_MS - 1)
        assert.deepStrictEqual(yield* live, ['feat/1/a'])
        assert.notStrictEqual(yield* startedBy('feat/1/a'), null)
        yield* TestClock.adjust(1)
        assert.deepStrictEqual(yield* live, [])
        assert.strictEqual(yield* startedBy('feat/1/a'), null)
      }).pipe(Effect.provide(w.layer))
    },
  )

  it.effect('a file of started/ whose name is not a branch is skipped and left; no started/ has none', () => {
    const w = world()
    return Effect.gen(function* () {
      assert.deepStrictEqual(yield* liveChildren({ to: 'orchestrator' }, rules), [])
      yield* w.fs.put(`${DIR}/started/%E0%A4%A.json`, '{}\n')
      yield* w.fs.put(`${DIR}/started/notes.txt`, 'x')
      assert.deepStrictEqual(yield* liveChildren({ to: 'orchestrator' }, rules), [])
      assert.ok(w.fs.text(`${DIR}/started/%E0%A4%A.json`))
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('lists the markers that report to the target and are checked out, and clears the others', () => {
    const w = world([at('feat/1/a'), at('feat/3/c'), at('chore/alpha')])
    return Effect.gen(function* () {
      yield* recordStarted({ branch: 'feat/2/b', issue: 2, to: 'orchestrator' })
      yield* TestClock.adjust('2 minutes')
      yield* recordStarted({ branch: 'feat/1/a', issue: 1, to: 'orchestrator' })
      yield* recordStarted({ branch: 'feat/3/c', issue: 3, to: 'coordinator', theme: 'alpha' })
      yield* recordStarted({ branch: 'chore/alpha', issue: null, to: 'orchestrator', theme: 'alpha' })
      yield* TestClock.adjust('2 minutes')
      const live = (target: { to: 'orchestrator' | 'coordinator'; theme?: string }) =>
        Effect.map(liveChildren(target, rules), (list) => list.map((m) => m.branch).sort())
      assert.deepStrictEqual(yield* live({ to: 'orchestrator' }), ['chore/alpha', 'feat/1/a'])
      assert.strictEqual(yield* startedBy('feat/2/b'), null)
      assert.deepStrictEqual(yield* live({ to: 'coordinator', theme: 'alpha' }), ['feat/3/c'])
      assert.deepStrictEqual(yield* live({ to: 'coordinator', theme: 'beta' }), [])
      assert.deepStrictEqual(yield* live({ to: 'coordinator' }), ['feat/3/c'])
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('a child that checked out another branch in the worktree it was started in is alive there', () => {
    const w = world([{ path: '/w/feat-1-a', branch: 'feat/1/b' }])
    return Effect.gen(function* () {
      yield* recordStarted({ branch: 'feat/1/a', issue: 1, to: 'orchestrator', worktree: '/w/feat-1-a' })
      yield* recordStarted({ branch: 'feat/2/a', issue: 2, to: 'orchestrator' })
      yield* TestClock.adjust('2 minutes')
      const live = yield* liveChildren({ to: 'orchestrator' }, rules)
      assert.deepStrictEqual(
        live.map((m) => m.branch),
        ['feat/1/a'],
        'the marker with no worktree is alive only on its branch',
      )
      w.checkout.worktrees = []
      assert.deepStrictEqual(yield* liveChildren({ to: 'orchestrator' }, rules), [])
      assert.strictEqual(yield* startedBy('feat/1/a'), null, 'its worktree gone, the marker is cleared')
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('a worktree still on the name Orca gave its branch is alive under its conventional marker', () => {
    const w = world([{ path: '/w/other', branch: 'olivia/feat-7-x' }])
    return Effect.gen(function* () {
      yield* recordStarted({ branch: 'feat/7/x', issue: 7, to: 'orchestrator' })
      yield* TestClock.adjust('2 minutes')
      assert.deepStrictEqual(
        (yield* liveChildren({ to: 'orchestrator' }, rules)).map((m) => m.branch),
        ['feat/7/x'],
      )
    }).pipe(Effect.provide(w.layer))
  })
})

describe('the parent of a branch, at the review limit', () => {
  const RULES = branchRules({})

  it.effect('a branch still on the name Orca gave it has the marker of its conventional name', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* recordStarted({ branch: 'feat/7/x', issue: 7, to: 'orchestrator' })
      const marker = { branch: 'feat/7/x', issue: 7, to: 'orchestrator' as const }
      assert.deepStrictEqual(yield* reportsTo('feat/7/x', RULES), marker)
      assert.deepStrictEqual(yield* reportsTo('olivia/feat-7-x', RULES), marker)
      assert.strictEqual(yield* reportsTo('feat/8/y', RULES), null)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('a branch checked out after the one started has the marker of the worktree it runs in', () => {
    const w = world([], '/w/feat-7-x')
    return Effect.gen(function* () {
      const marker = { branch: 'feat/7/x', issue: 7, to: 'orchestrator' as const, worktree: '/w/feat-7-x' }
      yield* recordStarted(marker)
      assert.deepStrictEqual(yield* reportsTo('feat/7/stacked', RULES), marker)
      w.checkout.here = '/w/elsewhere'
      assert.strictEqual(yield* reportsTo('feat/7/stacked', RULES), null)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('a mailbox that cannot be found has no parent', () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* reportsTo('feat/7/x', RULES), null)
    }).pipe(Effect.provide(failing('no git'))),
  )

  it.effect('the limit goes to a coordinator by theme, once until it is answered; a write that fails is said', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* TestClock.setTime(AT)
      const marker = { branch: 'feat/7/x', issue: 7, to: 'coordinator' as const, theme: 'alpha' }
      const first = yield* askAtLimit(marker, 'feat/7/x', '#7 feat/7/x: lntt review limit\n\n- f1')
      assert.deepStrictEqual(first.asked, {
        id: '20261017-101500-issue-7-review-limit',
        to: 'coordinator',
        path: `${DIR}/to-coordinator-alpha/20261017-101500-issue-7-review-limit.md`,
      })
      assert.strictEqual(
        first.line,
        'limit: sent 20261017-101500-issue-7-review-limit to the coordinator alpha; wait with: pnpm exec lntt ask --wait 20261017-101500-issue-7-review-limit',
      )
      const again = yield* askAtLimit(marker, 'feat/7/x', '#7 feat/7/x: lntt review limit')
      assert.match(again.line, /^limit: already sent 20261017-101500-issue-7-review-limit /)
      // Another branch's limit is its own.
      const other = yield* askAtLimit({ ...marker, branch: 'feat/8/y', issue: 8 }, 'feat/8/y', '#8 feat/8/y: limit')
      assert.match(other.line, /^limit: sent 20261017-101500-issue-8-review-limit /)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('a limit that cannot be written is a line, not a failure', () =>
    Effect.gen(function* () {
      const marker = { branch: 'feat/7/x', issue: null, to: 'orchestrator' as const }
      assert.deepStrictEqual(yield* askAtLimit(marker, 'feat/7/x', 'feat/7/x: limit'), {
        asked: null,
        line: 'limit: could not send to the orchestrator: outside a git repository',
      })
    }).pipe(Effect.provide(failing('outside a git repository'))),
  )
})
