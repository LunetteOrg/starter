// `lntt review status`: what the rounds of the current branch left, and the removal of what is kept for
// branches that are merged or gone.

import * as Console from 'effect/Console'
import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { documentFlags, PendingQuery } from '../../ports/document.ts'
import { EXIT_CODES, ended, failure, ReviewLayer, usageError } from './outcome.ts'

const on = (name: string, description: string) =>
  Flag.Boolean(name).pipe(Flag.withDescription(description), Flag.withDefault(false))

const flags = {
  ...documentFlags,
  body: on('body', 'the lines of the pull request body: each finding dropped, followed up or pre-existing'),
  clear: on('clear', "remove the current branch's state once it is merged, or a state that cannot be read"),
  prune: on('prune', 'remove the states of the branches that are gone'),
  'dry-run': on('dry-run', 'with --prune, say what would go and remove nothing'),
}

interface StatusFlags {
  readonly json: boolean
  readonly query: Option.Option<string>
  readonly body: boolean
  readonly clear: boolean
  readonly prune: boolean
  readonly 'dry-run': boolean
}

// What is wrong with flags that do not go together, null when nothing is.
function misused({ json, query, body, clear, prune, 'dry-run': dry }: StatusFlags): string | null {
  const document = json || Option.isSome(query)
  if (clear && json) return '--clear does not take --json'
  if (clear && Option.isSome(query)) return '--clear does not take --query'
  if (body && (document || clear || prune)) return '--body goes alone'
  if (prune && (clear || document)) return '--prune takes only --dry-run'
  if (dry && !prune) return '--dry-run goes with --prune'
  return null
}

export const status = Command.make('status', flags, (given) =>
  Effect.gen(function* () {
    const wrong = misused(given)
    if (wrong !== null) return yield* usageError(wrong)
    const layer = yield* ReviewLayer
    if (given.clear) {
      // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
      const app = yield* Effect.promise(() => import('../app/clear.ts'))
      return yield* app.clear.pipe(Effect.provide(layer), Effect.mapError(failure))
    }
    if (given.prune) {
      // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
      const app = yield* Effect.promise(() => import('../app/prune.ts'))
      return yield* app.prune(given['dry-run']).pipe(Effect.provide(layer), Effect.mapError(failure))
    }
    // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
    const app = yield* Effect.promise(() => import('../app/status.ts'))
    const document = given.json || Option.isSome(given.query)
    const answer = yield* app
      .status(given.body ? 'body' : document ? 'document' : 'summary')
      .pipe(Effect.provide(layer), Effect.mapError(failure))
    const { noRound } = answer
    if (Option.isSome(given.query)) {
      const code = EXIT_CODES[answer.outcome]
      ;(yield* PendingQuery).query = {
        input: JSON.stringify(answer.document),
        expression: given.query.value,
        json: given.json,
        command: 'lntt review',
        code,
        // With no state at all, a failure while running (jq's 5) exits as no round does, there being
        // none to read, with jq's message: the expression may be at fault too.
        ...(noRound === undefined
          ? {}
          : { onFailure: (exitCode: number) => (exitCode === 5 ? { code, line: noRound } : null) }),
      }
      return
    }
    if (given.json) yield* Console.log(JSON.stringify(answer.document, null, 2))
    // Not among the lines a person pastes into a pull request body.
    else if (given.body && noRound !== undefined) yield* Console.error(noRound)
    else for (const line of answer.lines) yield* Console.log(line)
    yield* ended(answer.outcome)
  }),
).pipe(
  Command.withDescription(
    "the current branch's review state: each level as its count, the outcome, and a line per thing to act on",
  ),
)
