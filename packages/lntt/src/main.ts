// lntt on effect/cli (docs/adr/lntt-architecture.md#the-cli-and-the-library-are-driving-adapters):
// every area's command composed under `lntt`, and the exit codes of the lntt command
// (docs/adr/lntt-command.md#decision). bin/lntt.ts sends here every command but `review`,
// `ci candidate` and `ci proved`, which have not yet taken that record's shape.
//
// Exit codes: a usage error (a CliError: an unknown subcommand or flag, flags that do not go
// together) exits 2, after effect/cli or the command has printed it; an expected failure of an area
// exits with the code it carries, 1 when it carries none, its message on stderr; a defect exits 1
// with its stack, and an interrupt 130 (run-command.ts).

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as NodeStdio from '@effect/platform-node-shared/NodeStdio'
import * as NodeTerminal from '@effect/platform-node-shared/NodeTerminal'
import * as Console from 'effect/Console'
import * as CliError from 'effect/cli/CliError'
import * as CliOutput from 'effect/cli/CliOutput'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { board } from './board/cli/board.ts'
import { branch } from './branch/cli/branch.ts'
import { checkCommand } from './check/cli/check.ts'
import { ci } from './ci/cli/ci.ts'
import { config } from './config/cli/config.ts'
import { exit, printed } from './exit.ts'
import { messages } from './messages/cli/messages.ts'
import { FsLive } from './platform/fs.ts'
import { SpawnerLive } from './platform/process.ts'
import { type DocumentQuery, PendingQuery } from './ports/document.ts'
import { pr } from './pull-request/cli/pr.ts'
import { runQuery } from './query.ts'
import { refs } from './refs/cli/refs.ts'
import { retro } from './retro/cli/retro.ts'
import { runCommand } from './run-command.ts'
import { syncCommands } from './sync/cli/sync.ts'
import { env } from './worktree/cli/env.ts'
import { worktree } from './worktree/cli/worktree.ts'

export const lntt = Command.make('lntt').pipe(
  Command.withDescription("a Lunette project's configuration, its agent files and its CI, from the command line"),
  Command.withSubcommands([
    board,
    branch,
    checkCommand,
    ci,
    ...config,
    ...messages,
    env,
    pr,
    refs,
    retro,
    ...syncCommands,
    worktree,
  ]),
)

// lntt's version, from the package.json of @lntt/lntt above this file: src/ in the repository,
// dist/src/ once published.
function version(): string {
  for (let dir = dirname(fileURLToPath(import.meta.url)); dir !== dirname(dir); dir = dirname(dir)) {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: string; version?: string }
      if (pkg.name === '@lntt/lntt') return pkg.version ?? 'unknown'
    } catch {}
  }
  return 'unknown'
}

// Help asked for, and the version, on stdout; what goes with a usage error on stderr, the help
// effect/cli prints for a command given without its subcommand included: stdout carries only a
// command's result (docs/adr/lntt-command.md#decision).
const Presenter = CliOutput.layerPresenter({
  present: (event) =>
    event._tag === 'InvalidInvocation' || (event._tag === 'Help' && event.reason === 'Implicit')
      ? Effect.gen(function* () {
          const formatter = yield* CliOutput.Formatter
          yield* Console.error(formatter.formatHelpDoc(event.helpDoc))
          if (event._tag === 'InvalidInvocation') yield* Console.error(formatter.formatErrors(event.errors))
        })
      : CliOutput.defaultPresenter.present(event),
})

// What effect/cli needs to run a command: the terminal, stdio, the file system, processes; and
// where it prints.
const CliLive = Layer.mergeAll(NodeTerminal.layer, NodeStdio.layer, FsLive, SpawnerLive, Presenter)

// The exit code of a command's failure: 2 for a usage error, which effect/cli or the command has
// already printed; for an expected failure of an area, its message on stderr and the exit code it
// carries, 1 when it carries none (`lntt inbox` with no child left to wait for carries 3). An empty
// message prints nothing: the command has said it on stdout (a FAIL of `lntt check`). The code
// leaves as exit.ts's Exit, which run-command.ts's teardown turns into the process's exit code.
export const withExitCodes = <A, R>(
  command: Effect.Effect<A, CliError.CliError | { readonly message: string; readonly exitCode?: number }, R>,
) =>
  command.pipe(
    Effect.catch((error) =>
      CliError.isCliError(error)
        ? Effect.sync(() => exit(2))
        : Effect.andThen(
            error.message === '' ? Effect.void : Console.error(error.message),
            Effect.sync(() => exit(error.exitCode ?? 1)),
          ),
    ),
  )

// The command line `args` (without `lntt`) run as `lntt`, with its exit code.
export const runMain = (args: ReadonlyArray<string>) =>
  withExitCodes(Command.runWith(lntt, { version: version() })(args)).pipe(Effect.provide(CliLive))

// Runs `args` as the process's main program: it never returns. A --query the command left runs
// once the runner has let go of the signals (src/ports/document.ts), its code the exit code.
export function main(args: ReadonlyArray<string>): Promise<never> {
  const pending: { query: DocumentQuery | null } = { query: null }
  return runCommand(runMain(args).pipe(Effect.provideService(PendingQuery, pending)), {
    after: async () => (pending.query === null ? 0 : printed(await runQuery({ code: 0, ...pending.query }))),
  })
}
