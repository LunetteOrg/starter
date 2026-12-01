// What `lntt path`, `lntt get` and `lntt operator` print: the file in use, a value of the
// configuration, the operator's profile. A value is plain JSON on one line, for a script.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { getConfigValue, getValue } from '../domain/project.ts'
import { OperatorProfile } from '../ports/operator-profile.ts'
import { ProjectConfig, plain } from '../ports/project-config.ts'

const json = (value: unknown) => Console.log(JSON.stringify(value))

// The configuration file in use.
export const printPath = Effect.gen(function* () {
  yield* Console.log((yield* (yield* ProjectConfig).locate).path)
})

// The value at a dotted key; project.phase alone reads its default.
export const printValue = Effect.fnUntraced(function* (key: string) {
  const { data } = yield* (yield* ProjectConfig).file
  yield* json(yield* plain(() => getConfigValue(data, key)))
})

// The operator's profile, merged; the files it was read from, in merge order; or one key of it.
export const printOperator = Effect.fnUntraced(function* (show: 'profile' | 'sources' | { key: string }) {
  const { profile, sources } = yield* (yield* OperatorProfile).read
  if (show === 'profile') return yield* json(profile)
  if (show === 'sources') {
    for (const source of sources) yield* Console.log(source)
    return
  }
  yield* json(yield* plain(() => getValue(profile, show.key)))
})
