// `lntt check`: what is checked without judgement, on effect/cli, a driving adapter of the check
// area (docs/adr/lntt-architecture.md#the-cli-and-the-library-are-driving-adapters). The handlers
// load the use case (../app/run.ts) and the area's live layers (../live.ts) with import() when they
// run.
//
//   lntt check [<area> [<check>]] [--base <ref>] [--json] [--query <jq>]
//     agents-md | skills | plugin | workflows [automated]
//     decisions [structure | board-refs [<file>...] | numbers [<file>...]]
//     tests [levels | focus | rules | touched]
//     body [template | --pr <n> | -]
//   lntt check cite <path:line>...
//
// --base, --json and --query are the parent's shared flags: they are read before or after the area.
// The results are printed on stdout; a FAIL exits 1 and says nothing more. A check that cannot run
// is `lntt: error: <message>`, a configuration that does not hold `lntt: <message>`, both exit 1; a
// usage error (a CliError) exits 2.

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
import type * as Path from 'effect/Path'
import type { ProjectConfig } from '../../config/ports/project-config.ts'
import { documentFlags, PendingQuery } from '../../ports/document.ts'
import type { Stdin } from '../../ports/stdin.ts'
import type { ProjectFiles } from '../../sync/ports/project-files.ts'
import type { Shipped } from '../../sync/ports/shipped.ts'
import type { Area } from '../domain/areas.ts'
import { ANCHOR_LINE } from '../domain/cite.ts'
import { failed, formatJson, formatText } from '../domain/results.ts'
import type { Changes } from '../ports/changes.ts'
import { CheckFailed, type ProjectTree } from '../ports/project-tree.ts'
import type { PullRequests } from '../ports/pull-requests.ts'
import type { TestRunner } from '../ports/test-runner.ts'

type CheckPorts =
  | ProjectTree
  | Changes
  | PullRequests
  | TestRunner
  | Shipped
  | ProjectFiles
  | ProjectConfig
  | Stdin
  | Path.Path

// The layers the use case runs on: by default the live ones, loaded when a handler runs; a spec
// gives the memory adapters.
export const CheckLayer = Context.Reference<Layer.Layer<CheckPorts>>('@lntt/lntt/check/cli/CheckLayer', {
  defaultValue: () =>
    // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
    Layer.unwrap(Effect.promise(() => import('../live.ts')).pipe(Effect.map((live) => live.CheckLive))),
})

// A check failed: its results, already on stdout, say it, so there is no message.
export class ChecksRed extends Data.TaggedError('ChecksRed')<{ message: '' }> {}

const usage = (message: string) => new CliError.ValidationError({ message })

const base = Flag.String('base').pipe(
  Flag.withDescription('limit a check to what the diff from this ref touches, where that makes sense'),
  Flag.optional,
)

const parent = Command.make('check').pipe(Command.withSharedFlags({ ...documentFlags, base }))

type SharedFlags = {
  readonly json: boolean
  readonly query: Option.Option<string>
  readonly base: Option.Option<string>
}

// A type alone: no code of app/ is loaded here.
type CheckCommand = import('../app/run.ts').CheckCommand

// The results of `command`, printed as the flags ask; a query is left to src/main.ts, with the exit
// code the results give.
const run = Effect.fnUntraced(function* (command: CheckCommand, flags: SharedFlags) {
  const layer = yield* CheckLayer
  // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
  const { checkResults } = yield* Effect.promise(() => import('../app/run.ts'))
  const found = yield* checkResults({
    ...command,
    ...Option.match(flags.base, { onNone: () => ({}), onSome: (base) => ({ base }) }),
  }).pipe(
    Effect.provide(layer),
    Effect.mapError(
      (error) =>
        new CheckFailed({
          message:
            error._tag === 'ConfigInvalid' || error._tag === 'NoConfig'
              ? `lntt: ${error.message}`
              : `lntt: error: ${error.message}`,
        }),
    ),
  )
  const red = failed(found)
  if (Option.isSome(flags.query)) {
    ;(yield* PendingQuery).query = {
      input: formatJson(found),
      expression: flags.query.value,
      json: flags.json,
      command: 'lntt check',
      code: red ? 1 : 0,
    }
    return
  }
  const text = (flags.json ? formatJson(found) : formatText(found)).replace(/\n$/, '')
  if (text !== '') yield* Console.log(text)
  if (red) return yield* new ChecksRed({ message: '' })
})

const runShared = (command: CheckCommand) => Effect.flatMap(parent, (flags) => run(command, flags))

// One check of an area that takes nothing of its own.
const check = (area: Area, name: string, description: string) =>
  Command.make(name, {}, () => runShared({ kind: 'area', area, check: name })).pipe(
    Command.withDescription(description),
  )

const areaAlone = (area: Area, description: string) =>
  Command.make(area, {}, () => runShared({ kind: 'area', area })).pipe(Command.withDescription(description))

const files = (description: string) =>
  Argument.String('file').pipe(Argument.withDescription(description), Argument.variadic())

const agentsMd = areaAlone('agents-md', 'the managed block of AGENTS.md matches its source')

const skills = areaAlone(
  'skills',
  'every shared skill has its stub in .agents/skills/ and .claude/skills/, unedited, and no stub names a skill gone',
)

const plugin = areaAlone('plugin', 'the Lunette plugin and the install hook in .claude/settings.json')

const workflows = areaAlone('workflows', 'the workflow lines lntt sync writes hold delivery.automated').pipe(
  Command.withSubcommands([check('workflows', 'automated', 'the lines that hold delivery.automated')]),
)

const decisions = areaAlone(
  'decisions',
  'the decision logs of recording; with --base, the diff inventory and the figures of the records it touches',
).pipe(
  Command.withSubcommands([
    check(
      'decisions',
      'structure',
      'index and files both ways, references to records, append-only residues, file name, title, status',
    ),
    Command.make('board-refs', { files: files('the files to read (none: every log that forbids them)') }, ({ files }) =>
      runShared({ kind: 'area', area: 'decisions', check: 'board-refs', files: [...files] }),
    ).pipe(Command.withDescription('no reference to the board in the logs whose boardReferences is false')),
    Command.make('numbers', { files: files('the files to read (none: the records the diff touches)') }, ({ files }) =>
      Effect.gen(function* () {
        const flags = yield* parent
        if (files.length === 0 && Option.isNone(flags.base)) {
          // Found by the handler, which knows the shared flags: effect/cli prints only its parser's.
          const error = usage('numbers needs files or --base')
          yield* Console.error(`lntt check: ${error.message}`)
          return yield* error
        }
        yield* run({ kind: 'area', area: 'decisions', check: 'numbers', files: [...files] }, flags)
      }),
    ).pipe(Command.withDescription('every line carrying a figure, of the files or (--base) of the records touched')),
  ]),
)

const tests = areaAlone('tests', 'the tests as tests.levels and tests.rules describe them: every check below').pipe(
  Command.withSubcommands([
    check('tests', 'levels', "every test file at exactly one level, opening its level's harness"),
    check('tests', 'focus', '.only, a new .skip or todo, a test with no assertion'),
    check('tests', 'rules', 'the patterns tests.rules forbids in tests'),
    check('tests', 'touched', '(needs --base) the changed lines and the tests that run them'),
  ]),
)

const body = Command.make(
  'body',
  {
    from: Argument.String('-').pipe(Argument.withDescription('- to read the body on stdin'), Argument.optional),
    pr: Flag.String('pr').pipe(
      Flag.withDescription("the pull request to read (default: the current branch's)"),
      Flag.optional,
    ),
  },
  ({ from, pr }) =>
    runShared({
      kind: 'area',
      area: 'body',
      ...(Option.isSome(from)
        ? { check: '-', body: 'stdin' as const }
        : { body: Option.match(pr, { onNone: () => ({}), onSome: (pr) => ({ pr: Number(pr) }) }) }),
    }),
).pipe(
  Command.validate(({ from, pr }) => {
    if (Option.isSome(from) && from.value !== '-') {
      return Effect.fail(usage(`no check ${from.value} in body: -, template`))
    }
    if (Option.isSome(pr) && Option.isSome(from)) return Effect.fail(usage('give --pr <n> or -, not both'))
    if (Option.isSome(pr) && !/^[1-9]\d*$/.test(pr.value)) {
      return Effect.fail(usage(`--pr takes a number, not ${pr.value}`))
    }
    return Effect.void
  }),
  Command.withDescription(
    "the retrospective block of a pull request body (of a candidate's retrospective comment), and of the template",
  ),
  Command.withSubcommands([
    check('body', 'template', 'the pull request template holds the block lntt pr block prints'),
  ]),
)

const cite = Command.make(
  'cite',
  {
    anchors: Argument.String('path:line').pipe(
      Argument.withDescription('a line of a file; a range, a list or a column names its first line'),
      Argument.variadic(),
    ),
  },
  ({ anchors }) => runShared({ kind: 'cite', anchors: [...anchors] }),
).pipe(
  Command.validate(({ anchors }) => {
    if (anchors.length === 0) return Effect.fail(usage('give at least one path:line'))
    const bad = anchors.find((anchor) => !ANCHOR_LINE.test(anchor))
    return bad === undefined ? Effect.void : Effect.fail(usage(`${bad} is not path:line`))
  }),
  Command.withDescription('what is on those lines; FAIL for a line or file that does not exist'),
)

export const checkCommand = parent.pipe(
  Command.withHandler((flags) => run({ kind: 'all' }, flags)),
  Command.withDescription(
    'what is checked without judgement, one area per review lens; alone, every area. Each check says PASS, FAIL or NOT RUN with its reason (INFO: printed, neither); exit 1 on a FAIL',
  ),
  Command.withSubcommands([agentsMd, skills, plugin, workflows, decisions, tests, body, cite]),
  // Added last, it runs whichever area is named.
  Command.validate(({ base }) =>
    Option.isSome(base) && (base.value === '' || base.value.startsWith('-'))
      ? Effect.fail(usage(`--base ${base.value || "''"} is not a ref`))
      : Effect.void,
  ),
)
