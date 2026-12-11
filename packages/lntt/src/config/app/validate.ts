// `lntt validate`: the schema, checked on reading, then what it cannot express. A failure is a
// ConfigInvalid; a warning (what matches the schema and still reads otherwise) is said and the
// file stays valid; a delivery.review lntt review refuses is its own error, at its first round.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { checkMissing, checkReferences } from '../domain/references.ts'
import { reviewRounds, reviewWarnings } from '../domain/review-rounds.ts'
import { ConfigInvalid, ProjectConfig } from '../ports/project-config.ts'

export interface Validation {
  // The message of a configuration that does not hold, null when it holds.
  failure: string | null
  warnings: string[]
}

const indent = (lines: string[]) => lines.map((l) => `  ${l}`).join('\n')

// What the configuration at `path` gets past the schema: the references between lists, the keys
// the board skills need, then the warnings.
export function validation(path: string, data: Record<string, unknown>): Validation {
  const wrong = checkReferences(data)
  const missing = checkMissing(data)
  const parts = [
    ...(wrong.length > 0 ? [`a value names no entry of its list:\n${indent(wrong)}`] : []),
    ...(missing.length > 0 ? [`a key the board skills need is missing:\n${indent(missing)}`] : []),
  ]
  if (parts.length > 0) return { failure: `${path}: ${parts.join('\n')}`, warnings: [] }
  return { failure: null, warnings: reviewWarnings(reviewRounds(data)) }
}

export const validateConfig = Effect.gen(function* () {
  const { path, data } = yield* (yield* ProjectConfig).file
  const { failure, warnings } = validation(path, data)
  if (failure !== null) return yield* new ConfigInvalid({ message: failure })
  for (const warning of warnings) yield* Console.error(`lntt validate: warning: ${warning}`)
})
