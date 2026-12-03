// The refs area's ports in memory, for the specs: the remotes, the repository and the titles given,
// with the lookups recorded; a cache that is a text, or no place for one.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { Why } from '../domain/refs.ts'
import { RefCache } from '../ports/ref-cache.ts'
import { RefTitles } from '../ports/ref-titles.ts'

export interface TitlesWorld {
  remotes?: string | null
  repository?: string | null
  // By key; any other is unknown.
  titles?: Record<string, { title: string; url: string } | Why>
}

export function RefTitlesMemory(world: TitlesWorld = {}) {
  const asked: string[] = []
  const layer = Layer.succeed(RefTitles)(
    RefTitles.of({
      remotes: Effect.sync(() =>
        world.remotes === undefined ? 'remote.origin.url git@github.com:o/r.git' : world.remotes,
      ),
      repository: Effect.sync(() => (world.repository === undefined ? 'o/r' : world.repository)),
      lookUp: (key) =>
        Effect.sync(() => {
          asked.push(key)
          return world.titles?.[key] ?? 'unknown'
        }),
    }),
  )
  return { layer, asked }
}

// A cache holding `cache.text`; with `cache` null, no place for one.
export function RefCacheMemory(cache: { text: string | null } | null) {
  const layer = Layer.succeed(RefCache)(
    RefCache.of({
      read: Effect.sync(() => (cache === null ? null : { text: cache.text })),
      write: (merge) =>
        Effect.sync(() => {
          if (cache !== null) cache.text = merge(cache.text)
        }),
    }),
  )
  return { layer, cache }
}
