import type { Refs, RefsRun } from '../refs/domain/refs.ts'

// The references of a text with their titles, the Promise form of `lntt refs`'s use case
// (src/refs/app/resolve.ts) for a script: git and gh run through `run`, the cache is a file on this
// machine, `now` the clock. It loads Effect when called.
export async function resolveRefs(
  text: string,
  { run, now, cached = false }: { run: RefsRun; now: () => number; cached?: boolean },
): Promise<Refs> {
  const [Effect, { findRefs }, { refsOverRun }] = await Promise.all([
    import('effect/Effect'),
    import('../refs/app/resolve.ts'),
    import('../refs/live.ts'),
  ])
  return Effect.runPromise(findRefs(text, { cached, now: Effect.sync(now) }).pipe(Effect.provide(refsOverRun(run))))
}
