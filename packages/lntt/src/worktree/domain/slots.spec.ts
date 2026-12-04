import { assert, describe, it } from '@effect/vitest'
import { slotIn, slotsOf } from './slots.ts'

describe('the slot of a workspace', () => {
  it('the slots a file holds: a JSON object of whole numbers from 1, else none', () => {
    assert.deepStrictEqual(slotsOf('{"/a": 1, "/b": 2}'), { '/a': 1, '/b': 2 })
    for (const text of ['nope', 'null', '[1]', '"x"', '3', '{"/a": "one"}', '{"/a": 1.5}', '{"/a": 0}', '{"/a": -2}']) {
      assert.strictEqual(slotsOf(text), null, text)
    }
  })

  it('a new workspace takes the lowest free slot from 1; one with a slot keeps it', () => {
    const live = new Set(['/main', '/a', '/b'])
    const a = slotIn({}, live, '/a')
    assert.deepStrictEqual(a, { slot: 1, slots: { '/a': 1 } })
    const b = slotIn(a.slots, live, '/b')
    assert.deepStrictEqual(b, { slot: 2, slots: { '/a': 1, '/b': 2 } })
    assert.deepStrictEqual(slotIn(b.slots, live, '/a'), { slot: 1, slots: b.slots })
  })

  it('a workspace gone frees its slot for the next one', () => {
    assert.deepStrictEqual(slotIn({ '/a': 1, '/b': 2 }, new Set(['/main', '/c']), '/c'), {
      slot: 1,
      slots: { '/c': 1 },
    })
  })
})
