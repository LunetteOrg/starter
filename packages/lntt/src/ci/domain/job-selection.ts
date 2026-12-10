// The jobs `lntt ci local --job` names, checked against those the configuration has.

import * as Result from 'effect/Result'
import type { Job } from './plan.ts'
import { CiUsage } from './usage.ts'

// The job keys `only` names, when the configuration has every one of them.
export function namedJobKeys(jobs: Job[], only: string[] | undefined): Result.Result<string[] | undefined, CiUsage> {
  const unknown = only?.find((key) => !jobs.some((job) => job.key === key))
  return unknown === undefined
    ? Result.succeed(only)
    : Result.fail(new CiUsage({ message: `no job ${unknown} (${jobs.map((job) => job.key).join(', ')})` }))
}
