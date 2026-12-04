// `lntt ask`, `lntt inbox` and `lntt answer` on effect/cli, the driving adapter of the messages
// area (docs/adr/lntt-architecture.md#the-cli-and-the-library-are-driving-adapters). Each handler
// loads its use case (../app/) and the area's live layers (../live.ts) with import() when it runs.
//
//   lntt ask --to <orchestrator|coordinator|child> [--issue <n>] [--theme <slug>] [--topic <slug>]
//            [--timeout <s>] [--interval <s>] <question | ->         ../app/ask.ts
//   lntt ask --wait <id> [--timeout <s>] [--interval <s>]           ../app/ask.ts
//   lntt inbox [--as <role>] [--issue <n>] [--theme <slug>] [--wait | --follow]
//              [--timeout <s>] [--interval <s>]                     ../app/inbox.ts
//   lntt answer <id> <text | ->                                     ../app/answer.ts
//
// The environment fills what the flags leave: LNTT_ROLE the role of `inbox`, LNTT_ISSUE a child's
// issue and LNTT_THEME a coordinator's theme (each only for its role), LNTT_POLL_SECONDS the
// interval (20 s otherwise). A failure is labelled with its command, exit 1; an inbox with no child
// left to wait for exits 3.

import * as Config from 'effect/Config'
import * as Console from 'effect/Console'
import * as Context from 'effect/Context'
import * as Argument from 'effect/cli/Argument'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import type { ProjectConfig } from '../../config/ports/project-config.ts'
import { Stdin } from '../../ports/stdin.ts'
import { type Address, pollMs } from '../domain/rules.ts'
import type { CheckedOut } from '../ports/checked-out.ts'
import type { Mailbox } from '../ports/mailbox.ts'

// What a command of the messages area could not do, labelled with it: exit 1, or the exit code the
// failure carries (3: no child reports to the inbox).
export class MessagesFailed extends Data.TaggedError('MessagesFailed')<{ message: string; exitCode: number }> {}

// The layers the use cases run on: by default the live ones, loaded when a handler runs; a spec
// gives the memory adapters.
export const MessagesLayer = Context.Reference<Layer.Layer<Mailbox | CheckedOut | ProjectConfig | Stdin>>(
  '@lntt/lntt/messages/cli/MessagesLayer',
  {
    defaultValue: () =>
      // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
      Layer.unwrap(Effect.promise(() => import('../live.ts')).pipe(Effect.map((live) => live.MessagesLive))),
  },
)

const usage = (message: string) => Effect.fail(new CliError.ValidationError({ message }))

const text = (name: string, description: string) =>
  Flag.String(name).pipe(Flag.withDescription(description), Flag.optional)

// A text flag of `ask`; given empty, it counts as not given, as it did before effect/cli.
const given = (name: string, description: string) =>
  text(name, description).pipe(Flag.map(Option.filter((value: string) => value !== '')))

// A variable of the environment, None when it is not set or empty.
const variable = (name: string): Effect.Effect<Option.Option<string>> =>
  Config.option(Config.String(name)).pipe(
    Effect.map(Option.filter((value: string) => value !== '')),
    Effect.orElseSucceed(() => Option.none<string>()),
  )

// Seconds on the command line, milliseconds inside.
const seconds = (value: Option.Option<string>, flag: string) =>
  Option.match(value, {
    onNone: () => Effect.succeed(undefined),
    onSome: (raw) =>
      /^\d+(\.\d+)?$/.test(raw) && Number(raw) > 0
        ? Effect.succeed(Number(raw) * 1000)
        : usage(`${flag} takes a number of seconds, not ${raw}`),
  })

const issueNumber = (value: Option.Option<string>) =>
  Option.match(value, {
    onNone: () => Effect.succeed(undefined),
    onSome: (raw) =>
      /^[1-9]\d*$/.test(raw) ? Effect.succeed(Number(raw)) : usage(`--issue takes a number, not ${raw}`),
  })

// --interval, else LNTT_POLL_SECONDS when it is a number of seconds, else 20 s.
const interval = (flag: Option.Option<string>) =>
  Effect.gen(function* () {
    const given = yield* seconds(flag, '--interval')
    if (given !== undefined) return given
    return pollMs(Option.getOrUndefined(yield* variable('LNTT_POLL_SECONDS')))
  })

const timeout = (flag: Option.Option<string>) =>
  Effect.map(seconds(flag, '--timeout'), (ms) => (ms === undefined ? {} : { timeoutMs: ms }))

const waiting = {
  timeout: text('timeout', 'how long to wait, in seconds (default: no end)'),
  interval: text('interval', 'how often to look, in seconds (default: LNTT_POLL_SECONDS, else 20)'),
}

// The use case of `command` on the area's layers: its failures labelled with the command, a text
// given as - read from stdin.
const run = <A, E extends { readonly message: string }, R extends Mailbox | CheckedOut | ProjectConfig | Stdin>(
  command: string,
  program: Effect.Effect<A, E | CliError.CliError, R>,
) =>
  Effect.gen(function* () {
    const layer = yield* MessagesLayer
    return yield* program.pipe(
      // A usage error found by the handler is said here: effect/cli prints only its parser's.
      Effect.tapError((error) =>
        CliError.isCliError(error) && 'message' in error
          ? Console.error(`lntt ${command}: ${error.message}`)
          : Effect.void,
      ),
      Effect.mapError((error) =>
        CliError.isCliError(error)
          ? error
          : new MessagesFailed({
              message: `lntt ${command}: ${error.message}`,
              exitCode: (error as { exitCode?: number }).exitCode ?? 1,
            }),
      ),
      Effect.provide(layer),
    )
  })

// A text given as an argument, or - to read it from stdin.
const textOf = (argument: string) =>
  argument === '-' ? Effect.flatMap(Stdin, (stdin) => stdin.read) : Effect.succeed(argument)

export const ask = Command.make(
  'ask',
  {
    to: given('to', 'who the question goes to: orchestrator, coordinator or child'),
    issue: given('issue', "the child's issue (to a child: its mailbox; to the others: the topic says it)"),
    theme: given('theme', "the coordinator's theme"),
    topic: given('topic', 'the slug the message is named by (default: from the question)'),
    wait: text('wait', 'only wait for the answer to a message already sent, by its id'),
    ...waiting,
    question: Argument.String('question').pipe(
      Argument.withDescription('the question, or - to read it from stdin'),
      Argument.variadic(),
    ),
  },
  (flags) =>
    run(
      'ask',
      Effect.gen(function* () {
        const wait = { intervalMs: yield* interval(flags.interval), ...(yield* timeout(flags.timeout)) }
        // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
        const app = yield* Effect.promise(() => import('../app/ask.ts'))
        if (Option.isSome(flags.wait)) {
          if (flags.question.length > 0) {
            return yield* usage('--wait takes the id of a message already sent, and no question')
          }
          for (const flag of ['to', 'issue', 'theme', 'topic'] as const) {
            if (Option.isSome(flags[flag]))
              return yield* usage(`--wait takes no --${flag}: the message is already addressed`)
          }
          return yield* app.waitFor(flags.wait.value, wait)
        }
        if (Option.isNone(flags.to)) return yield* usage('give --to')
        if (flags.question.length !== 1) return yield* usage('give the question as one argument')
        const issue = yield* issueNumber(flags.issue)
        const question = yield* textOf(flags.question[0] as string)
        return yield* app.askQuestion(
          flags.to.value,
          question,
          {
            ...Option.match(flags.topic, { onNone: () => ({}), onSome: (topic) => ({ topic }) }),
            ...(issue === undefined ? {} : { issue }),
            ...Option.match(flags.theme, { onNone: () => ({}), onSome: (theme) => ({ theme }) }),
          },
          wait,
        )
      }),
    ),
).pipe(
  Command.withDescription(
    "a question to the orchestrator, a coordinator or a child, through the agents' mailbox; prints the answer when it comes",
  ),
)

export const inbox = Command.make(
  'inbox',
  {
    as: text('as', 'the role whose messages to read: orchestrator, coordinator or child (default: LNTT_ROLE)'),
    issue: text('issue', "a child's issue (default for a child: LNTT_ISSUE)"),
    theme: text('theme', "a coordinator's theme (default for a coordinator: LNTT_THEME)"),
    wait: Flag.Boolean('wait').pipe(
      Flag.withDescription('wait for a message, while a child reports to the role (none left: exit 3)'),
      Flag.withDefault(false),
    ),
    follow: Flag.Boolean('follow').pipe(
      Flag.withDescription('print each message as it arrives, while a child reports to the role (none left: exit 3)'),
      Flag.withDefault(false),
    ),
    ...waiting,
  },
  (flags) =>
    run(
      'inbox',
      Effect.gen(function* () {
        // An empty --as is given, as it was before effect/cli: no LNTT_ROLE in its place.
        const found = Option.isSome(flags.as) ? flags.as : yield* variable('LNTT_ROLE')
        if (Option.isNone(found) || found.value === '') return yield* usage('give --as, or set LNTT_ROLE')
        if (flags.wait && flags.follow) return yield* usage('--wait and --follow are exclusive')
        // The environment's address applies to the role it fits: a session that exports both can
        // read as a child and as a coordinator.
        const issue = yield* issueNumber(
          Option.isSome(flags.issue) || found.value !== 'child' ? flags.issue : yield* variable('LNTT_ISSUE'),
        )
        const theme =
          Option.isSome(flags.theme) || found.value !== 'coordinator' ? flags.theme : yield* variable('LNTT_THEME')
        const address: Address = {
          ...(issue === undefined ? {} : { issue }),
          ...Option.match(theme, { onNone: () => ({}), onSome: (value) => ({ theme: value }) }),
        }
        const wait = { intervalMs: yield* interval(flags.interval), ...(yield* timeout(flags.timeout)) }
        // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
        const app = yield* Effect.promise(() => import('../app/inbox.ts'))
        return yield* app.readInbox({ role: found.value, address, wait: flags.wait, follow: flags.follow, ...wait })
      }),
    ),
).pipe(Command.withDescription('the unanswered messages to a role, one JSON line each (id, to, topic, path, question)'))

export const answer = Command.make(
  'answer',
  {
    words: Argument.String('id and text').pipe(
      Argument.withDescription("the message's id, then the answer (- to read it from stdin)"),
      Argument.variadic(),
    ),
  },
  ({ words }) =>
    run(
      'answer',
      Effect.gen(function* () {
        const [id, reply, ...rest] = words
        if (!id || rest.length > 0) return yield* usage('give the id of the message and the answer')
        if (reply === undefined) return yield* usage('give the text, or - to read it from stdin')
        const body = yield* textOf(reply)
        // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
        const app = yield* Effect.promise(() => import('../app/answer.ts'))
        return yield* app.writeAnswer(id, body)
      }),
    ),
).pipe(Command.withDescription('the answer to a message, written next to it; prints its path'))

export const messages = [ask, inbox, answer] as const
