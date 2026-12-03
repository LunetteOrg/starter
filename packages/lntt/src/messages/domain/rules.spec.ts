import { assert, describe, it } from '@effect/vitest'
import { messageDirectory } from './rules.ts'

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
