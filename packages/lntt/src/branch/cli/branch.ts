// `lntt branch`: the branch's commands on effect/cli, a driving adapter of the branch area
// (docs/adr/lntt-architecture.md#the-cli-and-the-library-are-driving-adapters). Each handler loads
// its use case (../app/) and the area's live layers (../live.ts) with import() when it runs.
//
//   lntt branch name --issue <n> [--type <type>] [--slug <slug>]   ../app/name.ts
//   lntt branch name --type <type> --slug <slug>
//   lntt branch check [--branch <name>] [--pre-push]               ../app/check.ts
//   lntt branch rename                                              ../app/rename.ts
//
// A failure is labelled `lntt branch: <message>`; src/main.ts prints it and exits 1, and a usage
// error (a CliError) exits 2.

import * as Context from 'effect/Context'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import type { ProjectConfig } from '../../config/ports/project-config.ts'
import type { Stdin } from '../../ports/stdin.ts'
import type { BranchIssues } from '../ports/branch-issues.ts'
import { BranchFailed, type Checkout } from '../ports/checkout.ts'
import type { LinkedIssue } from '../ports/linked-issue.ts'

type BranchPorts = Checkout | BranchIssues | LinkedIssue | ProjectConfig | Stdin

// The layers the branch's use cases run on: by default the live ones, loaded when a handler runs;
// a spec gives the memory adapters.
export const BranchLayer = Context.Reference<Layer.Layer<BranchPorts>>('@lntt/lntt/branch/cli/BranchLayer', {
  defaultValue: () =>
    // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
    Layer.unwrap(Effect.promise(() => import('../live.ts')).pipe(Effect.map((live) => live.BranchLive))),
})

// A use case, loaded by `load`, run on BranchLayer; its failure labelled with the command.
const runUseCase = <A>(
  load: () => Promise<A>,
  program: (module: A) => Effect.Effect<void, BranchFailed, BranchPorts>,
) =>
  Effect.gen(function* () {
    const layer = yield* BranchLayer
    const module = yield* Effect.promise(load)
    yield* program(module).pipe(Effect.provide(layer))
  }).pipe(Effect.mapError((error) => new BranchFailed({ message: `lntt branch: ${error.message}` })))

const invalid = (message: string) => Effect.fail(new CliError.ValidationError({ message }))

// A text flag; given empty, it counts as not given, as it did before effect/cli.
const text = (name: string, description: string) =>
  Flag.String(name).pipe(
    Flag.withDescription(description),
    Flag.optional,
    Flag.map(Option.filter((value: string) => value !== '')),
  )

const name = Command.make(
  'name',
  {
    issue: text('issue', 'the issue the branch is for'),
    type: text('type', 'the type, instead of the one the issue gives (feat, fix, chore, …)'),
    slug: text('slug', "the slug, instead of the one the issue's title gives"),
  },
  ({ issue, type, slug }) =>
    runUseCase(
      // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
      () => import('../app/name.ts'),
      ({ printName }) =>
        printName({
          issue: Option.match(issue, { onNone: () => null, onSome: Number }),
          ...Option.match(type, { onNone: () => ({}), onSome: (type) => ({ type }) }),
          ...Option.match(slug, { onNone: () => ({}), onSome: (slug) => ({ slug }) }),
        }),
    ),
).pipe(
  Command.validate(({ issue, type, slug }) => {
    if (Option.isSome(issue) && !/^[1-9]\d*$/.test(issue.value)) {
      return invalid(`--issue takes a number, not ${issue.value}`)
    }
    if (Option.isNone(issue) && (Option.isNone(type) || Option.isNone(slug))) {
      return invalid('without --issue, give --type and --slug')
    }
    return Effect.void
  }),
  Command.withDescription(
    'the branch name for an issue: type/issue/slug, from its type or labels and its title; without an issue, type/no-issue/slug',
  ),
)

const check = Command.make(
  'check',
  {
    branch: text('branch', 'the branch to check (default: the current one)'),
    prePush: Flag.Boolean('pre-push').pipe(
      Flag.withDescription('check the branches a push creates or updates, from the lines git gives the hook on stdin'),
      Flag.withDefault(false),
    ),
  },
  ({ branch, prePush }) =>
    runUseCase(
      // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
      () => import('../app/check.ts'),
      ({ checkBranches }) =>
        checkBranches(
          prePush ? { prePush } : Option.match(branch, { onNone: () => ({}), onSome: (branch) => ({ branch }) }),
        ),
    ),
).pipe(Command.withDescription('exit 1 when the branch does not follow the convention, with the name it should have'))

const rename = Command.make('rename', {}, () =>
  runUseCase(
    // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
    () => import('../app/rename.ts'),
    ({ renameBranch }) => renameBranch,
  ),
).pipe(
  Command.withDescription(
    'rename the current branch to the convention, from the name a tool gave it or, in Orca, from the linked issue; never fails',
  ),
)

export const branch = Command.make('branch').pipe(
  Command.withDescription('branch names: type/issue/slug, whatever tool created the branch'),
  Command.withSubcommands([name, check, rename]),
)
