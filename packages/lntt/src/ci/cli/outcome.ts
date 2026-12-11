// How a command of `lntt ci` that does not pass ends: its exit code and what it prints, the same
// for the three of them.

import * as Console from 'effect/Console'
import * as CliError from 'effect/cli/CliError'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import { CiFailed } from '../ports/local-commit.ts'

// The answer is no: a red CI, a pull request left off the candidate, a tree not proved. The line
// that says it is already on stdout, so there is no message; exit 1.
export class CiRed extends Data.TaggedError('CiRed')<{ message: '' }> {}

// What the run's configuration or event makes a usage error, found once they are read.
const USAGE = new Set(['UnknownJob', 'NotPullRequestNumber', 'TriggerMissing'])

// A usage error the command finds itself: one line on stderr, exit 2 (effect/cli prints only its
// parser's).
export const usageError = (message: string): Effect.Effect<never, CliError.CliError> =>
  Effect.andThen(Console.error(`lntt ci: ${message}`), Effect.fail(new CliError.ValidationError({ message })))

// The use case's failure as the command's: a usage error, or any other, one line, exit 1.
export const ciOutcome = (error: {
  readonly _tag: string
  readonly message: string
}): Effect.Effect<never, CliError.CliError | CiFailed> =>
  USAGE.has(error._tag)
    ? usageError(error.message)
    : Effect.fail(new CiFailed({ message: `lntt ci: ${error.message}` }))
