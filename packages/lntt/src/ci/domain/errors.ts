// What keeps `lntt ci` from going on, each with the line the command prints after `lntt ci: `.

import * as Data from 'effect/Data'

// The run cannot start or go on: a working tree with uncommitted changes, a base this clone does
// not have, a workflow that does not parse, a CircleCI configuration the CLI refuses. Exit 1.
export class CiFailed extends Data.TaggedError('CiFailed')<{ message: string }> {}

// What was asked does not fit the configuration: a --job it does not have. Exit 2.
export class CiUsage extends Data.TaggedError('CiUsage')<{ message: string }> {}

// The ci:local lock could not be taken: one line, naming the lock and --no-lock. Exit 1.
export class CiLockError extends Data.TaggedError('CiLockError')<{ message: string }> {}
