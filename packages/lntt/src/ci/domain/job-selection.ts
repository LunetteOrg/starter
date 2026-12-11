// The jobs `lntt ci local --job` names, checked against those the configuration has.

import * as Data from 'effect/Data'
import * as Result from 'effect/Result'
import type { Job } from './plan.ts'

// A --job the configuration does not have: a usage error.
export class UnknownJob extends Data.TaggedError('UnknownJob')<{ message: string }> {}

// The job keys `only` names, when the configuration has every one of them.
export function namedJobKeys(jobs: Job[], only: string[] | undefined): Result.Result<string[] | undefined, UnknownJob> {
  const unknown = only?.find((key) => !jobs.some((job) => job.key === key))
  return unknown === undefined
    ? Result.succeed(only)
    : Result.fail(new UnknownJob({ message: `no job ${unknown} (${jobs.map((job) => job.key).join(', ')})` }))
}
