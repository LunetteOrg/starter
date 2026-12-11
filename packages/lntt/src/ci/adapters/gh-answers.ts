// gh's answers read for the adapters of this area: JSON of the shape the caller expects, one
// document or one per line. An answer that is no JSON, or of another shape, is a GhError naming it,
// as a refused call is.

import * as Effect from 'effect/Effect'
import { GhError, type GhRunner } from '../../platform/gh.ts'

const parsed = <A>(args: string[], out: string) =>
  Effect.try({
    try: () => JSON.parse(out) as A,
    catch: () => new GhError({ args, output: `not JSON: ${out.slice(0, 80)}` }),
  })

// A list, as `read` below takes one.
export const listOf = <A>(value: unknown): A[] => {
  if (!Array.isArray(value)) throw new Error('not a list')
  return value as A[]
}

// The document `args` answers, through `read`, which throws on a shape it does not expect.
export const ghDocument = <A, B>(run: GhRunner, args: string[], read: (value: A) => B) =>
  Effect.flatMap(run(args), (out) =>
    Effect.flatMap(parsed<A>(args, out), (value) =>
      Effect.try({
        try: () => read(value),
        catch: () => new GhError({ args, output: `an answer of another shape: ${out.slice(0, 80)}` }),
      }),
    ),
  )

// The documents `args` answers, one per line: a page of a paginated call each.
export const ghLines = <A>(run: GhRunner, args: string[]) =>
  Effect.flatMap(run(args), (out) =>
    Effect.forEach(
      out.split('\n').filter((line) => line.trim() !== ''),
      (line) => parsed<A>(args, line),
    ),
  )
