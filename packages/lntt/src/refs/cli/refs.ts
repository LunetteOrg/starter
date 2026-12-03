// `lntt refs`: the references of a text with their titles, on effect/cli, a driving adapter of
// the refs area (docs/adr/lntt-architecture.md#the-cli-and-the-library-are-driving-adapters). The
// handler loads its use case (../app/) and the area's live layers (../live.ts) with import() when
// it runs.
//
//   lntt refs [--cached] [<text>...]      ../app/resolve.ts; no text: stdin
//
// A text neither given nor piped is a usage error (exit 2); a stdin that cannot be read is a
// failure labelled `lntt refs: <message>` (exit 1).

import * as Console from 'effect/Console'
import * as Context from 'effect/Context'
import * as Argument from 'effect/cli/Argument'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { Stdin } from '../../ports/stdin.ts'
import type { RefCache } from '../ports/ref-cache.ts'
import type { RefTitles } from '../ports/ref-titles.ts'

// What `lntt refs` cannot do: read its stdin. Said by its message, exit 1.
export class RefsFailed extends Data.TaggedError('RefsFailed')<{ message: string }> {}

// The layers the use case runs on: by default the live ones, loaded when the handler runs; a spec
// gives the memory adapters.
export const RefsLayer = Context.Reference<Layer.Layer<RefTitles | RefCache | Stdin>>('@lntt/lntt/refs/cli/RefsLayer', {
  defaultValue: () =>
    // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
    Layer.unwrap(Effect.promise(() => import('../live.ts')).pipe(Effect.map((live) => live.RefsLive))),
})

const NO_TEXT = 'give the text, or pipe it on stdin'

export const refs = Command.make(
  'refs',
  {
    cached: Flag.Boolean('cached').pipe(
      Flag.withDescription('look no title up: read the cache only'),
      Flag.withDefault(false),
    ),
    text: Argument.String('text').pipe(
      Argument.withDescription('the text, its arguments joined by line breaks (none: read from stdin)'),
      Argument.variadic(),
    ),
  },
  ({ cached, text }) =>
    Effect.gen(function* () {
      const layer = yield* RefsLayer
      const program = Effect.gen(function* () {
        const stdin = yield* Stdin
        if (text.length === 0 && (yield* stdin.isTerminal)) {
          yield* Console.error(`lntt refs: ${NO_TEXT}`)
          return yield* new CliError.ValidationError({ message: NO_TEXT })
        }
        const input =
          text.length > 0
            ? text.join('\n')
            : yield* stdin.read.pipe(
                Effect.mapError((error) => new RefsFailed({ message: `lntt refs: ${error.message}` })),
              )
        // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
        const { printRefs } = yield* Effect.promise(() => import('../app/resolve.ts'))
        yield* printRefs(input, { cached })
      })
      yield* program.pipe(Effect.provide(layer))
    }),
).pipe(
  Command.withDescription(
    'the issue and pull request references of the text with their titles, from gh, cached for a day: one JSON object (repository, mentions with their positions, refs)',
  ),
)
