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
const USAGE = new Set(['CiUsage', 'TriggerMissing'])

// The use case's failure as the command's: a usage error is one line on stderr, exit 2 (effect/cli
// prints only its parser's); any other, one line, exit 1.
export const ciOutcome = (error: {
  readonly _tag: string
  readonly message: string
}): Effect.Effect<never, CliError.CliError | CiFailed> => {
  const message = `lntt ci: ${error.message}`
  return USAGE.has(error._tag)
    ? Effect.andThen(Console.error(message), Effect.fail(new CliError.ValidationError({ message: error.message })))
    : Effect.fail(new CiFailed({ message }))
}
