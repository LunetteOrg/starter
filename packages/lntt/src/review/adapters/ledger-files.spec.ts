import { assert, describe, it } from '@effect/vitest'
import { branchesIn, branchKey, keyBranch } from './ledger-files.ts'

describe('a branch name as a file name', () => {
  it('is percent-encoded, a capital as % and its lower-case hexadecimal code', () => {
    assert.strictEqual(branchKey('feat/1/x'), 'feat%2F1%2Fx')
    assert.strictEqual(branchKey('Fix/A'), '%46ix%2F%41')
    assert.strictEqual(branchKey('J'), '%4a')
    assert.strictEqual(branchKey('release/1.2_é'), 'release%2F1.2_%C3%A9')
  })

  it('reads back, and a name that is not valid percent-encoding is no branch', () => {
    for (const branch of ['feat/1/x', 'Fix/A', 'release/1.2_é', '100%']) {
      assert.strictEqual(keyBranch(branchKey(branch)), branch)
    }
    assert.strictEqual(keyBranch('%E0'), null)
  })

  it('is the only name of the branch: another encoding of it names no branch', () => {
    const state = ['feat%2F1%2Fx', 'Fix%2FA', '%4A', 'a%2fb', '%E0'].map((name) => `${name}.json`)
    assert.deepStrictEqual(branchesIn([...state, 'notes.txt'], ['feat%2F1%2Fx.json']), ['feat/1/x'])
  })
})
