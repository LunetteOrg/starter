// `lntt refs`: the references of a text with their titles. Without the session's repository
// (outside a git repository, gh failing) nothing is looked up and no cached title is read.
// `cached`: no title is looked up, only the cache is read. `now`: the time entries are kept with,
// the Clock's. It asks only for ports: RefTitles and RefCache.

import * as Clock from 'effect/Clock'
import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import {
  type Cache,
  LOOKUPS_AT_ONCE,
  mentions,
  mergedCache,
  parseCache,
  type Refs,
  type Resolved,
  type Why,
} from '../domain/refs.ts'
import { RefCache } from '../ports/ref-cache.ts'
import { RefTitles } from '../ports/ref-titles.ts'

// The sha256 of a text, in hexadecimal: what the cache keeps of the remotes.
const digest = (text: string) =>
  Effect.promise(() => crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))).pipe(
    Effect.map((hash) => [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')),
  )

const none = (ref: string, why: Why): Resolved => ({ ref, title: null, url: null, why })

export const resolveRefs = Effect.fnUntraced(function* (
  text: string,
  { cached = false, now = Clock.currentTimeMillis }: { cached?: boolean; now?: Effect.Effect<number> } = {},
) {
  const titles = yield* RefTitles
  const store = yield* RefCache
  const held = yield* store.read
  const cache = held ? parseCache(held.text, yield* now) : null
  const found: Cache = { repository: null, entries: new Map() }
  const read = cache ? yield* titles.remotes : null
  const remotesDigest = read === null ? null : yield* digest(read)
  // A cached repository holds only with remotes read now: git failing (null) matches none.
  let repository = cache?.repository && cache.repository.remotes === remotesDigest ? cache.repository.name : null
  if (cache && !repository) {
    repository = yield* titles.repository
    if (repository && remotesDigest !== null) {
      found.repository = { name: repository, at: yield* now, remotes: remotesDigest }
    }
  }
  const all = mentions(text, repository)
  const keys = [...new Set(all.flatMap((m) => (m.ref ? [m.ref] : [])))]
  let refs: Resolved[]
  if (!cache || !repository) refs = keys.map((k) => none(k, 'off'))
  else {
    refs = yield* Effect.forEach(
      keys,
      (k) =>
        Effect.gen(function* () {
          const hit = cache.entries.get(k)
          if (hit) return { ref: k, title: hit.title, url: hit.url } satisfies Resolved
          if (cached) return none(k, 'cached')
          const answer = yield* titles.lookUp(k)
          if (typeof answer === 'string') return none(k, answer)
          found.entries.set(k, { ...answer, at: yield* now })
          return { ref: k, ...answer } satisfies Resolved
        }),
      { concurrency: LOOKUPS_AT_ONCE },
    )
  }
  if (cache && (found.repository || found.entries.size)) {
    const at = yield* now
    yield* store.write((text) => mergedCache(text, found, at))
  }
  return { repository, mentions: all, refs } satisfies Refs
})

// What `lntt refs` prints: one JSON line. It always succeeds: a reference with no title says why.
export const printRefs = (text: string, options: { cached: boolean }) =>
  Effect.flatMap(resolveRefs(text, options), (refs) => Console.log(JSON.stringify(refs)))
