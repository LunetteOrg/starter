import { assert, describe, it } from '@effect/vitest'
import { pruneReason } from './prune.ts'

describe('the branches a prune leaves', () => {
  const refs = {
    local: new Map([
      ['main', false],
      ['feat/1/merged', true],
      ['feat/2/open', false],
      ['feat/6/here', true],
    ]),
    remote: new Set(['feat/3/remote']),
    checkedOut: new Set(['main', 'feat/4/here', 'feat/6/here']),
  }

  it('a branch checked out in a worktree stays, whatever its upstream; a local one whose upstream is gone goes', () => {
    assert.strictEqual(pruneReason('feat/4/here', refs), null)
    assert.strictEqual(pruneReason('feat/6/here', refs), null)
    assert.strictEqual(pruneReason('main', refs), null)
    assert.strictEqual(pruneReason('feat/1/merged', refs), 'its upstream is gone')
  })

  it('a branch left locally or on a remote stays; one with no branch of its name goes', () => {
    assert.strictEqual(pruneReason('feat/2/open', refs), null)
    assert.strictEqual(pruneReason('feat/3/remote', refs), null)
    assert.strictEqual(pruneReason('feat/5/gone', refs), 'no branch of that name is left')
  })
})
