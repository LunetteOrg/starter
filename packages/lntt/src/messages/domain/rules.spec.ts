import { assert, describe, it } from '@effect/vitest'
import { isAlive, markerOf, messageDirectory, POLL_MS, pollMs } from './rules.ts'

const DIR = '/repo/.git/lntt-messages'

describe('where a message lives', () => {
  it('to-<role>, to-child-<issue> for one child, to-coordinator-<theme> for one coordinator', () => {
    assert.strictEqual(messageDirectory(DIR, 'coordinator'), `${DIR}/to-coordinator`)
    assert.strictEqual(messageDirectory(DIR, 'orchestrator'), `${DIR}/to-orchestrator`)
    assert.strictEqual(messageDirectory(DIR, 'child'), `${DIR}/to-child`)
    assert.strictEqual(messageDirectory(DIR, 'child', { issue: 84 }), `${DIR}/to-child-84`)
    assert.strictEqual(
      messageDirectory(DIR, 'coordinator', { theme: 'release-0-6-1' }),
      `${DIR}/to-coordinator-release-0-6-1`,
    )
  })

  it('a role that is not one of the three is refused', () => {
    assert.throws(() => messageDirectory(DIR, 'boss'), /orchestrator, coordinator or child/)
  })

  it('an issue narrows only a child, a theme only a coordinator, and a theme is a slug', () => {
    assert.throws(() => messageDirectory(DIR, 'coordinator', { issue: 84 }), /only a child/)
    assert.throws(() => messageDirectory(DIR, 'child', { theme: 'x' }), /only a coordinator/)
    assert.throws(() => messageDirectory(DIR, 'coordinator', { theme: '../x' }), /not a slug/)
  })
})

describe('markerOf', () => {
  const marker = (fields: Record<string, unknown>) =>
    markerOf(JSON.stringify({ branch: 'feat/7/x', issue: 7, to: 'orchestrator', ...fields }), 'feat/7/x')

  it('keeps the worktree a marker records; one with none is alive only on its branch', () => {
    assert.deepStrictEqual(marker({ worktree: '/w/x' }), {
      branch: 'feat/7/x',
      issue: 7,
      to: 'orchestrator',
      worktree: '/w/x',
    })
    assert.deepStrictEqual(marker({}), { branch: 'feat/7/x', issue: 7, to: 'orchestrator' })
  })

  it('a worktree that is not a folder named (empty, a number, null) makes the marker none', () => {
    assert.strictEqual(marker({ worktree: '' }), null)
    assert.strictEqual(marker({ worktree: 3 }), null)
    assert.strictEqual(marker({ worktree: null }), null)
  })
})

describe('isAlive', () => {
  const started = { branch: 'feat/7/x', issue: 7, to: 'orchestrator' as const }

  it('by its branch checked out, or by the folder it was started in whatever that holds now', () => {
    assert.isTrue(isAlive(started, new Set(['feat/7/x']), new Set()))
    assert.isFalse(isAlive(started, new Set(['feat/7/y']), new Set(['/w/x'])), 'no folder recorded')
    assert.isTrue(isAlive({ ...started, worktree: '/w/x' }, new Set(['feat/7/y']), new Set(['/w/x'])))
    assert.isFalse(isAlive({ ...started, worktree: '/w/x' }, new Set(['feat/7/y']), new Set(['/w/y'])))
  })
})

describe('pollMs', () => {
  it('LNTT_POLL_SECONDS when it is a positive number of seconds, else 20 s', () => {
    assert.strictEqual(pollMs('0.5'), 500)
    for (const value of [undefined, '', '0', '-1', 'soon']) assert.strictEqual(pollMs(value), POLL_MS)
  })
})
