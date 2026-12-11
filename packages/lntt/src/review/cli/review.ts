// `lntt review`: one review round on the current branch, and what a person and the author say after it, on
// effect/cli, the driving adapter of the review area
// (docs/adr/lntt-architecture.md#the-cli-and-the-library-are-driving-adapters). Each handler loads its
// use case (../app/) and the area's live layers (../live.ts) with import() when it runs.
//
//   lntt review [--base <branch>] [--plan]
//   lntt review reply <finding> <answer>
//   lntt review reply <finding> --fixed | --issue <n> | --decided <reason>
//   lntt review allow <rounds>
//   lntt review status [--json] [--query <jq>] [--body | --clear | --prune [--dry-run]]
//   lntt review cost [--json] [--query <jq>]
//
// Exit codes: 0 clean, 1 something to act on or a failure, 2 a usage error or a jq failure, 3 at the
// limit, 4 no round on this branch.

import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { allow } from './allow.ts'
import { cost } from './cost.ts'
import { alreadySaid, ended, ReviewLayer } from './outcome.ts'
import { reply } from './reply.ts'
import { status } from './status.ts'

export const review = Command.make(
  'review',
  {
    base: Flag.String('base').pipe(
      Flag.withDescription('the branch to compare with (default: the open candidate, else the default branch)'),
      Flag.optional,
    ),
    plan: Flag.Boolean('plan').pipe(
      Flag.withDescription('print the range, the lenses and their agents, and run nothing'),
      Flag.withDefault(false),
    ),
  },
  ({ base, plan }) =>
    Effect.gen(function* () {
      const layer = yield* ReviewLayer
      // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
      const app = yield* Effect.promise(() => import('../app/round.ts'))
      const outcome = yield* app
        .round({ base: Option.getOrUndefined(base), plan })
        .pipe(Effect.provide(layer), Effect.mapError(alreadySaid))
      yield* ended(outcome)
    }),
).pipe(
  Command.withDescription(
    'one review round on the current branch, by reviewers with no context of the conversation, on the agents delivery.review names',
  ),
  Command.withSubcommands([reply, allow, status, cost]),
)
