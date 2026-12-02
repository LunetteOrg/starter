import { assert, describe, it } from '@effect/vitest'
import { liveWorktrees, slotIn, slotsOf } from './local.ts'

describe('the slot of a worktree', () => {
  const porcelain = (...paths: string[]) => paths.map((p) => `worktree ${p}\nHEAD abc\ndetached\n`).join('\n')

  it('the slots a file holds: a JSON object of whole numbers, else none', () => {
    assert.deepStrictEqual(slotsOf('{"/a": 1, "/b": 2}'), { '/a': 1, '/b': 2 })
    for (const text of ['nope', 'null', '[1]', '"x"', '3', '{"/a": "one"}', '{"/a": 1.5}']) {
      assert.strictEqual(slotsOf(text), null, text)
    }
  })

  it('the worktrees git lists', () => {
    assert.deepStrictEqual([...liveWorktrees(porcelain('/main', '/a'))], ['/main', '/a'])
  })

  it('a new worktree takes the lowest free slot from 1; one with a slot keeps it', () => {
    const live = liveWorktrees(porcelain('/main', '/a', '/b'))
    const a = slotIn({}, live, '/a')
    assert.deepStrictEqual(a, { slot: 1, slots: { '/a': 1 } })
    const b = slotIn(a.slots, live, '/b')
    assert.deepStrictEqual(b, { slot: 2, slots: { '/a': 1, '/b': 2 } })
    assert.deepStrictEqual(slotIn(b.slots, live, '/a'), { slot: 1, slots: b.slots })
  })

  it('a worktree gone frees its slot for the next one', () => {
    const live = liveWorktrees(porcelain('/main', '/c'))
    assert.deepStrictEqual(slotIn({ '/a': 1, '/b': 2 }, live, '/c'), { slot: 1, slots: { '/c': 1 } })
  })
})
