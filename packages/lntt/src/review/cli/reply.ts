// `lntt review reply <finding>`: the author's word on a finding. With an answer it goes to the sessions of
// the reviewers who found it, when the finding blocks, and is the reason it is dropped otherwise;
// --fixed, --issue and --decided say how it ended.
//
// effect/cli reads a flag wherever it stands and keeps no order between flags and words, so an answer
// beside a flag is refused, never guessed: an answer that holds a dash of its own is quoted, or follows
// `--`.

import * as Argument from 'effect/cli/Argument'
import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import type { AuthorReply } from '../domain/endings.ts'
import { alreadySaid, ended, ReviewLayer, usageError } from './outcome.ts'

interface ReplyArguments {
  readonly finding: string
  readonly answer: ReadonlyArray<string>
  readonly fixed: boolean
  readonly issue: Option.Option<string>
  readonly decided: Option.Option<string>
}

// The reply the arguments give, or what is wrong with them.
function replyOf({ finding, answer, fixed, issue, decided }: ReplyArguments): AuthorReply | string {
  if (finding.trim() === '') return 'give the finding first, then the answer or how it ended'
  const flags = [
    ...(fixed ? ['--fixed'] : []),
    ...(Option.isSome(issue) ? ['--issue'] : []),
    ...(Option.isSome(decided) ? ['--decided'] : []),
  ]
  if (flags.length > 1) return `give one of ${flags.join(', ')}`
  if (flags.length === 1 && answer.length > 0) {
    const words = Option.isSome(decided)
      ? 'quote the reason, or an answer that holds a flag'
      : 'quote an answer that holds a flag'
    return `${flags[0]} takes no words beside it: ${words}, or put the answer after --`
  }
  if (fixed) return { kind: 'fixed' }
  if (Option.isSome(issue)) {
    if (!/^#?[1-9]\d*$/.test(issue.value)) return '--issue takes the number of one issue'
    return { kind: 'issue', issue: Number(issue.value.replace('#', '')) }
  }
  if (Option.isSome(decided))
    return decided.value.trim() === '' ? '--decided takes the reason' : { kind: 'decided', reason: decided.value }
  const text = answer.join(' ')
  return text.trim() === '' ? 'give the finding and the answer' : { kind: 'answer', text }
}

export const reply = Command.make(
  'reply',
  {
    finding: Argument.String('finding').pipe(Argument.withDescription('its id, as lntt review status prints it')),
    answer: Argument.String('answer').pipe(
      Argument.withDescription('the answer to it, quoted, or after -- when it starts with a dash'),
      Argument.variadic(),
    ),
    fixed: Flag.Boolean('fixed').pipe(
      Flag.withDescription('fixed at the current head, which a round must then read'),
      Flag.withoutNegation,
      Flag.withDefault(false),
    ),
    issue: Flag.String('issue').pipe(Flag.withDescription('followed up by this issue'), Flag.optional),
    decided: Flag.String('decided').pipe(
      Flag.withDescription("dropped by a person's decision, with the reason they give, in quotes"),
      Flag.optional,
    ),
  },
  (given) =>
    Effect.gen(function* () {
      const said = replyOf(given)
      if (typeof said === 'string') return yield* usageError(said)
      const layer = yield* ReviewLayer
      // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
      const app = yield* Effect.promise(() => import('../app/reply.ts'))
      yield* ended(yield* app.reply(given.finding, said).pipe(Effect.provide(layer), Effect.mapError(alreadySaid)))
    }),
).pipe(Command.withDescription('answer the reviewers who found a finding, or say how it ended'))
