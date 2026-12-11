// The issues of this repository that closing references name; another repository's is skipped, with
// a line.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { localIssues } from '../../domain/closing-references.ts'
import type { CandidateRun } from './run.ts'

export const namedIssues = Effect.fnUntraced(function* ({ repo }: CandidateRun, refs: string[]) {
  const { numbers, elsewhere } = localIssues(repo, refs)
  for (const ref of elsewhere) yield* Console.log(`candidate: ${ref} is in another repository, skipping it.`)
  return numbers
})
