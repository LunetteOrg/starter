import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as TestClock from 'effect/testing/TestClock'
import { RefCacheMemory, RefTitlesMemory, type TitlesWorld } from '../adapters/memory.ts'
import { resolveRefs } from './resolve.ts'

const url = (n: number) => `https://github.com/o/r/issues/${n}`

// resolveRefs over the titles and the cache in memory.
const world = (titles: TitlesWorld = {}, cache: { text: string | null } | null = { text: null }) => {
  const t = RefTitlesMemory(titles)
  const c = RefCacheMemory(cache)
  return { asked: t.asked, cache: c.cache, layer: Layer.mergeAll(t.layer, c.layer) }
}

describe('resolveRefs', () => {
  it.effect(
    'the titles looked up, kept in the cache with the time they were asked; a later call reads the cache',
    () => {
      const w = world({ titles: { 'o/r#1': { title: 'One', url: url(1) } } })
      return Effect.gen(function* () {
        yield* TestClock.setTime(1_000_000)
        const out = yield* resolveRefs('#1 and #2')
        assert.strictEqual(out.repository, 'o/r')
        assert.deepStrictEqual(out.refs, [
          { ref: 'o/r#1', title: 'One', url: url(1) },
          { ref: 'o/r#2', title: null, url: null, why: 'unknown' },
        ])
        const kept = JSON.parse(w.cache?.text ?? '')
        assert.deepStrictEqual(kept['o/r#1'], { title: 'One', url: url(1), at: 1_000_000 })
        assert.strictEqual(kept.repository.name, 'o/r')
        assert.match(kept.repository.remotes, /^[0-9a-f]{64}$/)
        const again = yield* resolveRefs('#1', { cached: true })
        assert.deepStrictEqual(again.refs, [{ ref: 'o/r#1', title: 'One', url: url(1) }])
        assert.deepStrictEqual(w.asked, ['o/r#1', 'o/r#2'], 'the second call reads the cache only')
      }).pipe(Effect.provide(w.layer))
    },
  )

  it.effect('--cached: a reference not in the cache is not looked up', () => {
    const w = world({ titles: { 'o/r#1': { title: 'One', url: url(1) } } })
    return Effect.gen(function* () {
      const out = yield* resolveRefs('#1', { cached: true })
      assert.deepStrictEqual(out.refs, [{ ref: 'o/r#1', title: null, url: null, why: 'cached' }])
      assert.deepStrictEqual(w.asked, [])
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('why a lookup gave no title is said for its reference', () => {
    const w = world({ titles: { 'o/r#1': 'off', 'o/r#2': 'failed' } })
    return Effect.gen(function* () {
      const out = yield* resolveRefs('#1 #2')
      assert.deepStrictEqual(
        out.refs.map((r) => 'why' in r && r.why),
        ['off', 'failed'],
      )
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('no place for a cache (outside a repository): no repository, nothing looked up', () => {
    const w = world({ titles: { 'o/r#2': { title: 'Two', url: url(2) } } }, null)
    return Effect.gen(function* () {
      const out = yield* resolveRefs('#1 and o/r#2')
      assert.strictEqual(out.repository, null)
      assert.deepStrictEqual(out.refs, [{ ref: 'o/r#2', title: null, url: null, why: 'off' }])
      assert.deepStrictEqual(w.asked, [])
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('no repository: every reference is off, and the cache is left as it was', () => {
    const w = world({ repository: null })
    return Effect.gen(function* () {
      const out = yield* resolveRefs('o/r#2')
      assert.deepStrictEqual(out.refs, [{ ref: 'o/r#2', title: null, url: null, why: 'off' }])
      assert.strictEqual(w.cache?.text, null)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('a cached repository holds while the remotes read the same; other remotes ask again', () => {
    const w = world({ repository: 'o/r' })
    return Effect.gen(function* () {
      yield* resolveRefs('#1')
      const same = world({ repository: 'o/other' }, w.cache)
      assert.strictEqual((yield* resolveRefs('#1').pipe(Effect.provide(same.layer))).repository, 'o/r')
      yield* TestClock.adjust(1000)
      const moved = world({ repository: 'o/fork', remotes: 'remote.origin.url git@github.com:o/fork.git' }, w.cache)
      assert.strictEqual((yield* resolveRefs('#1').pipe(Effect.provide(moved.layer))).repository, 'o/fork')
      assert.strictEqual(JSON.parse(w.cache?.text ?? '').repository.name, 'o/fork')
    }).pipe(Effect.provide(w.layer))
  })
})
