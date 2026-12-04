// `lntt worktree start` on effect/cli, a driving adapter of the worktree area
// (docs/adr/lntt-architecture.md#the-cli-and-the-library-are-driving-adapters). The handler checks
// the flags that go together and reads the context file, then loads its use case (../app/start.ts)
// and the area's live layers (../live.ts) with import() when it runs.
//
//   lntt worktree start --issue <n> [--issue <n>]... [--host orca|herdr|git] [--kind <agent>]
//                       [--model <id>] [--effort <level>] [--no-agent] [--base <branch>]
//                       [--prompt <text>] [--theme <slug> [--parent <worktree>]
//                       [--context <file>] [--size XS|S|M|L|XL] [--workflow]]
//   lntt worktree start --coordinator --theme <slug> --issue <n>... [--approve <n>]... [same options]
//
// With no --host, the host is the one the session runs in (../live.ts reads it). LNTT_POLL_SECONDS
// is how often the gate looks for the orchestrator's answer (20 s otherwise). It prints one JSON
// line per worktree started, and the brief when no agent was started. A usage error exits 2; a
// failure is labelled `lntt worktree: <message>`, exit 1.

import * as Config from 'effect/Config'
import * as Console from 'effect/Console'
import * as Context from 'effect/Context'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import type { BranchIssues } from '../../branch/ports/branch-issues.ts'
import type { ProjectConfig } from '../../config/ports/project-config.ts'
import { pollMs } from '../../messages/domain/rules.ts'
import type { Mailbox } from '../../messages/ports/mailbox.ts'
import type { Agent, WorktreeHost } from '../domain/agent.ts'
import { THEME } from '../domain/coordinator.ts'
import type { StartCommand } from '../domain/start.ts'
import type { Approvals } from '../ports/approvals.ts'
import type { Bases } from '../ports/bases.ts'
import type { Briefs } from '../ports/briefs.ts'
import type { Host } from '../ports/host.ts'
import type { Workspace } from '../ports/workspace.ts'

// What `lntt worktree start` could not do, labelled with it: exit 1.
export class WorktreeFailed extends Data.TaggedError('WorktreeFailed')<{ message: string }> {}

export type StartServices = Host | Workspace | Briefs | Bases | Approvals | BranchIssues | Mailbox | ProjectConfig

// The layers of a start on `host` (the session's when it is undefined): by default the live ones,
// loaded when the handler runs; a spec gives the memory adapters.
export const StartLayer = Context.Reference<(host: WorktreeHost | undefined) => Layer.Layer<StartServices>>(
  '@lntt/lntt/worktree/cli/StartLayer',
  {
    defaultValue: () => (host) =>
      Layer.unwrap(
        // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
        Effect.promise(() => import('../live.ts')).pipe(Effect.map((live) => live.startLive(host))),
      ),
  },
)

const HOSTS: WorktreeHost[] = ['orca', 'herdr', 'git']
const CHILD_ONLY = ['parent', 'context', 'size', 'workflow'] as const

const say = (line: string) => Console.error(`lntt worktree: ${line}`)

// A usage error found by the handler: said here, since effect/cli prints only its parser's; exit 2.
const usage = (message: string) => Effect.andThen(say(message), Effect.fail(new CliError.ValidationError({ message })))

const text = (name: string, description: string) =>
  Flag.String(name).pipe(Flag.withDescription(description), Flag.optional)

const flags = {
  issue: Flag.String('issue').pipe(Flag.withDescription('an issue to start, once per issue'), Flag.atLeast(1)),
  host: text('host', 'orca, herdr or git (default: the host the session runs in)'),
  kind: text('kind', 'the agent CLI: claude, codex, opencode, …'),
  model: text('model', "the agent's model"),
  effort: text('effort', "the agent's effort"),
  agent: Flag.Boolean('agent').pipe(
    Flag.withDescription('start the agent; --no-agent prints its command and its brief instead'),
    Flag.withDefault(true),
  ),
  base: text('base', 'the branch the worktrees start from (default: the project’s base)'),
  prompt: text('prompt', 'instructions of your own, added after the brief'),
  coordinator: Flag.Boolean('coordinator').pipe(
    Flag.withDescription("start the theme's coordinator"),
    Flag.withDefault(false),
  ),
  theme: text('theme', 'the theme the issues belong to, a slug'),
  approve: Flag.String('approve').pipe(
    Flag.withDescription('a child the coordinator may start without asking, once per issue'),
    Flag.atLeast(0),
  ),
  parent: text('parent', "the coordinator's worktree, as the host selects it"),
  context: text('context', "a file with the theme's context for the child"),
  size: text('size', "the child's Size: XS, S, M, L or XL"),
  workflow: Flag.Boolean('workflow').pipe(
    Flag.withDescription("let the child run the harness's multi-agent mode"),
    Flag.withDefault(false),
  ),
}

type Flags = {
  readonly [K in keyof typeof flags]: (typeof flags)[K] extends Flag.Flag<infer A> ? A : never
}

// The flags checked against each other, the context file read: the command the use case runs.
const parse = Effect.fnUntraced(function* (values: Flags) {
  const value = (option: Option.Option<string>) => Option.getOrUndefined(Option.filter(option, (v) => v !== ''))
  const issues = values.issue
  for (const issue of issues) if (!/^[1-9]\d*$/.test(issue)) return yield* usage(`--issue takes a number, not ${issue}`)
  const host = value(values.host)
  if (host !== undefined && !HOSTS.includes(host as WorktreeHost))
    return yield* usage(`--host is ${HOSTS.join(', ')}, not ${host}`)
  const { coordinator } = values
  const theme = value(values.theme)
  if (theme !== undefined && !THEME.test(theme)) return yield* usage(`--theme is a slug (a-z, 0-9, -), not ${theme}`)
  if (coordinator && !theme) return yield* usage('--coordinator needs the theme: --theme <slug>')
  const child = {
    parent: value(values.parent),
    context: value(values.context),
    size: value(values.size),
    workflow: values.workflow,
  }
  for (const flag of CHILD_ONLY) {
    if (coordinator && child[flag]) return yield* usage(`--${flag} is a child’s: a coordinator has none`)
  }
  if (!coordinator && values.approve.length > 0)
    return yield* usage('--approve is the coordinator’s: the children it may start at once')
  for (const flag of CHILD_ONLY) {
    if (!coordinator && !theme && child[flag])
      return yield* usage(`--${flag} needs the theme the child belongs to: --theme <slug>`)
  }
  const approve: number[] = []
  for (const raw of values.approve) {
    if (!issues.includes(raw)) return yield* usage(`--approve ${raw} is not one of the --issue of the theme`)
    approve.push(Number(raw))
  }
  let context: string | undefined
  if (child.context !== undefined) {
    const file = child.context
    context = yield* Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(file)).pipe(
      Effect.mapError((error) => new WorktreeFailed({ message: `lntt worktree: ${error.message}` })),
    )
    if (!context.trim()) return yield* usage(`--context ${file} is empty`)
  }
  const kind = value(values.kind)
  const model = value(values.model)
  const effort = value(values.effort)
  const given: Partial<Agent> = {
    ...(kind ? { kind } : {}),
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
  }
  const base = Option.getOrUndefined(values.base)
  const prompt = Option.getOrUndefined(values.prompt)
  const seconds = yield* Config.option(Config.String('LNTT_POLL_SECONDS')).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
  )
  const parsed: StartCommand = {
    issues: issues.map(Number),
    given,
    noAgent: !values.agent,
    ...(base === undefined ? {} : { base }),
    ...(prompt === undefined ? {} : { prompt }),
    coordinator,
    ...(theme === undefined ? {} : { theme }),
    approve,
    ...(child.parent ? { parent: child.parent } : {}),
    ...(context === undefined ? {} : { context }),
    ...(child.size ? { size: child.size } : {}),
    workflow: child.workflow,
    pollMs: pollMs(Option.getOrUndefined(seconds)),
  }
  return { parsed, host: host as WorktreeHost | undefined }
})

const start = Command.make('start', flags, (values) =>
  Effect.gen(function* () {
    const { parsed, host } = yield* parse(values)
    const layer = (yield* StartLayer)(host)
    // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
    const { startWork } = yield* Effect.promise(() => import('../app/start.ts'))
    yield* startWork(parsed).pipe(
      Effect.mapError((error) => new WorktreeFailed({ message: `lntt worktree: ${error.message}` })),
      Effect.provide(layer),
    )
  }),
).pipe(
  Command.withDescription(
    'an agent on each issue, in a worktree of its own on its branch, on the host the session runs in; with --coordinator, a theme’s coordinator',
  ),
)

export const worktree = Command.make('worktree').pipe(
  Command.withDescription('worktrees for issues, each with its agent'),
  Command.withSubcommands([start]),
)
