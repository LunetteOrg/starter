---
status: accepted # proposed | accepted
date: 2026-11-23
tags: [lntt, effect, architecture, hexagonal, ports, adapters, cli, tests]
---

# The shape of `lntt`'s code

## Context

`@lntt/lntt` runs on Effect ([effect-in-lntt](./effect-in-lntt.md)), and its services already
have live and in-memory layers. What the code does not have is one place for each concern:

- **One command is spread across unrelated files.** A review is `review-cli.ts` (arguments),
  `review-store.ts` (its state) and the modules of `review/`, some in the folders of the shape
  below and some beside them.
- **The services are shaped by the technology, not by what `lntt` needs.** `Gh` is one service
  with the operations of several commands and a generic `graphql(query, vars)`: a command that
  sends GraphQL strings through it has specs that answer GraphQL, and a board on GitLab would
  change the program. A use case that calls `Git`'s commands directly is git's by construction.
- **A dispatcher beside the CLI** (`bin/lntt.ts`) that sends `lntt review` to a parser of its own,
  with its own copy of the handling of a usage error.
- **The same task done several ways:** test layers named `memory`, `at`, `none`,
  `over`, or missing.
- **Files that hold several roles** (`review/command.ts`, `platform/gh.ts`).

The goals of `lntt` are a board, a version control and a way of isolating work that can each be
replaced: GitHub Projects by GitLab or another tracker, git by Jujutsu, a worktree per issue by
another way of isolating work, the history kept elsewhere until it is published.

The code takes this shape one area at a time. Until an area has moved, what
[lntt-command](./lntt-command.md#decision) says of the entry point, the parsers and `--query`,
what [effect-in-lntt](./effect-in-lntt.md) says of the services (`Git`, `Gh`),
the edge, the library and the test levels describe its code; each passage is rewritten in the
change that moves the code it describes.

## Decision

`lntt`'s code is **hexagonal, per area**: the rules of an area know nothing of the machine, the
machine is reached through ports written in the area's terms, and the technology lives only in
adapters, chosen at the edge.

### Ports and adapters

The terms are those of Alistair Cockburn's *Ports and Adapters*, the architecture also called
hexagonal.

- **A port** is an interface the area declares for what it needs from outside: in Effect, a
  `Context.Service`. It belongs to the area that uses it, so it is written in that area's
  terms (read the board, apply a step) and not in a tool's (`graphql(query)`).
- **An adapter** is an implementation of a port that translates between the area and one
  technology: in Effect, a `Layer` that provides the service. The GitHub adapter turns a step
  into a GraphQL mutation and GitHub's answer into the board's state.
- **Driving adapters** call the area: the CLI and the library. **Driven adapters** are called
  by it, through its ports: GitHub, git, the file system, a process.

In object-oriented terms a port is an interface and an adapter an implementation, with two
constraints: the interface is shaped by its caller, and the implementation is the only place
that knows the technology.

### An area and its folders

An area is a feature of `lntt`: `board`, `worktree`, `review`, `ci`, `local` (the project's
app run on the machine), `check`, `config`, and the others its commands name. Its folder shows
the hexagon:

```
src/
  main.ts                 the CLI: every area's command and the exit codes
  lib/                    the library's Promise functions (review.ts)
  ports/                  what more than one area reads: WorkingDir, Stdin, PackageDir, --json and --query
  board/
    domain/               data, errors and rules: plain functions over values, nothing of the machine
    prompts/              the texts an area's agents are asked with, rendered from values (review/ alone)
    ports/                Context.Service interfaces, in the area's terms
    adapters/             one file per technology: github.ts, memory.ts
    app/                  the use cases: Effect programs that ask only for ports; the steps of a long one
                          in a folder of their own, one file each (ci/app/steps/)
    cli/                  the area's Command (effect/cli)
    live.ts               the area's live layers: its adapters, composed
  platform/               adapters shared across areas: process, git, gh, fs, stdin
```

| Folder | May import |
|---|---|
| `domain/` | other `domain/` files, the package's JSON schemas, plain libraries (a parser, a validator), and of Effect `effect/Data`, `effect/Result`, `effect/Schema` and `effect/Glob` alone: no `node:` |
| `prompts/` | what `domain/` may: a prompt is a plain function from values to text |
| the shared `src/ports/` | Effect: nothing of `lntt` |
| `ports/` | `domain/`, the shared `src/ports/`, Effect |
| `app/` | `domain/`, `prompts/`, `ports/`, the shared `src/ports/`, Effect |
| `adapters/` | `domain/`, `ports/`, the shared `src/ports/`, `platform/`, Effect |
| `cli/` | `domain/`, `ports/`, Effect's CLI; `app/` and `live.ts` with `import()` |
| `live.ts`, `main.ts`, `lib/` | anything: they compose |
| `platform/` | `platform/`, the shared `src/ports/`, Effect: no area |

Between areas, a file imports another area's `domain/`, `ports/` and `app/`, never its
`adapters/` or `cli/`, and the areas form no cycle: `ci` runs `local`'s use case, `local` imports
nothing of `ci`. Code of a group that has not yet taken this shape composes an area through its
`live.ts`, the area's adapters already put together (`lntt review` the mailbox, the
worktree's lock and the areas of `lntt check` its lenses are named after).

A file has one responsibility: one that needs an "and" to be described is two files. Biome
enforces the graph: `noImportCycles` for cycles, `noRestrictedImports` per folder for the table
above, each turned on for an area when its code takes this shape, and for `platform/` and the
shared `src/ports/`. Biome reads an `import()` as an
import: the `import()` of `app/` and `live.ts` in `cli/` carries a `biome-ignore` that names this
record, so a static one still fails.

An area takes this shape in one change, with its tests and the passages of the other records
that describe its code. Before that change, new code in the area (a new command, a new use case)
takes this shape beside the code that has not moved; a fix to existing code keeps the shape of
the code it fixes. A piece shared across areas that has not moved yet (`base/names.ts`) is
imported from where it is, as a named exception to the table in `biome.jsonc` with the issue
that moves it.

### The domain: data, errors and rules

- **`domain/` takes from Effect only modules that work on values**, allowed one by one:
  `effect/Data`, `effect/Result`, `effect/Schema`, `effect/Glob`. `Effect`, `Context`, `Layer` and
  what touches the machine (`FileSystem`, `Path`, processes, `Clock`) stay out: a domain function
  returns a value, never a program, and an id, the time or the machine's state reaches it as an
  argument. Another module joins the list here and in `biome.jsonc` together.
- **Of `Schema`, only the functions that give a value** (`decodeUnknownResult`,
  `decodeUnknownOption`, `is`), not those that give an `Effect`. Biome sees imports, not calls, so
  the review checks this.
- **A domain function's expected failure is a `Data.TaggedError` in a `Result`**, declared in the
  domain file that finds it; `app/` brings it into the program with `Effect.fromResult`. What a
  check finds wrong in a project is its result, not a failure. The domains of `board`, `ci`,
  `config`, `messages`, `sync` and `worktree` throw plain errors, which their ports, use cases or adapters
  turn into the area's failure; new domain functions there return a `Result`.

### Ports in the domain's terms

- **A port says what the area needs, not how a tool does it.** The board reads its state and
  applies a step:

  ```ts
  class BoardStore extends Context.Service<BoardStore, {
    readonly read: (board: BoardRef) => Effect.Effect<BoardState, BoardFailed>
    readonly apply: (state: BoardState, step: BoardStep) => Effect.Effect<void, BoardFailed>
  }>()('@lntt/lntt/board/BoardStore') {}
  ```

  GraphQL lives in the adapters that reach GitHub (`board/adapters/github.ts` and
  `ready-board-github.ts`, `ci/adapters/candidate-repository-github.ts` and
  `candidate-board-github.ts`), over the runner of `platform/gh.ts`, and in no port or use case; a
  board on GitLab is another adapter beside them.
- **Where the technology is a standard, the port takes its concepts, not its commands.** Version
  control is two ports, by intent: `Workspace` (where the work on an issue happens: a git
  worktree, a clone, a Jujutsu workspace, a branch in place) and `History` (how the work is
  recorded and published: commits and a push, Jujutsu changes and bookmarks, a store that is
  published at the end), declared in `ci/ports/history.ts`, its first user. A use case never names `git add`, a staging area or a worktree.
- **A port's expected failure is declared in the port's file** (`BoardFailed` in
  `board/ports/board-store.ts`), as a `Data.TaggedError`: it says what went wrong in reaching
  outside, where a domain error says which rule the values break.
- **A use case fails with an error declared in the file of a port it uses:** the port's own, or a
  separate one when the command must tell it apart (`LockedError` in
  `worktree/ports/lock-files.ts`, beside `LockFailed`). A caller imports a port and its failures
  from one place, and `ports/` is importable from every area. What only a command of `cli/` raises,
  to give its exit code, is declared there.
- **Each port has one way in.** The configuration is `ProjectConfig`, the `config` area's port,
  which the other areas import from `config/ports/`; only its adapters read the files. A process
  is started only in `platform/process` (`start`, `run`, `which`), used by adapters; a use case
  never starts one.
- **The place is a reference, not an argument.** The directory a port works in is
  `WorkingDir`, a `Context.Reference` declared in the shared `src/ports/` whose default is `.`, the
  process's directory when a call reads it (Effect keeps a reference's default once computed, so
  an absolute path would outlive a `process.chdir`); an adapter reads it on each call. A part of a program that works
  elsewhere gets another value, for that part alone, and stays free of adapters:

  ```ts
  const created = yield* Workspace.start(issue)
  yield* setUp.pipe(Effect.provideService(WorkingDir, created.path))
  ```

### Adapters

- **An adapter is a separate export, named `<Port><Technology>`:** `BoardStoreGitHub`,
  `BoardStoreMemory`, `LedgerFs`. A port's file imports none of its adapters; only the
  composing files (`live.ts`, `main.ts`, `lib/`) and the tests do.
- **An adapter takes the services it uses when its layer is built**, and gives each effect it
  returns only those, with `Effect.provideService`: the caller's Console, Clock and
  configuration stay the caller's.
- **Every port has a `memory` adapter**, which starts from a given state and records what it was
  asked, so a spec asserts the state that results, not the strings sent to a tool.

### The CLI and the library are driving adapters

- **The CLI is `effect/cli`.** Each area exports a `Command` (its flags, arguments, description
  and handler); `main.ts` composes them under `lntt`. Help and shell completion are generated
  from them. `--json` and `--query` are one shared pair of flags that every command printing a
  document declares, so they keep their place after the command (`lntt env --json`):
  `documentFlags` in the shared `src/ports/document.ts`, whose query `main.ts` runs once the
  runner has let go of the signals.
- **A command's declaration loads its use case when it runs.** The handler imports `app/` and
  the area's `live.ts` with `import()`, so `main.ts` loads every declaration and only the
  code of the command that runs, as [lntt-command](./lntt-command.md#decision) asks of a
  group. The layers come through a `Context.Reference` of the area's `cli/` whose default loads
  `live.ts` (`BoardLayer`), so a spec of the `Command` gives the `memory` adapters instead.
- **`main.ts` gives the exit codes** of [the `lntt` command](./lntt-command.md#decision): a
  `CliError` is a usage error and exits 2, its help and errors on stderr so that stdout carries
  only a result; an area's expected failure, which its handler labels with the command
  (`lntt board sync: …`), exits 1 with that message alone; the rest are
  [effect-in-lntt](./effect-in-lntt.md#how-a-command-runs-is-interrupted-and-exits)'s.
- **The library's place is `lib/`:** its `Promise` functions (`askAll`, `runRound`) run a
  use case with its live layers, and a function whose domain form gives a `Result` throws an `Error`
  (`reviewConfig`). No file in an area imports `lib/`. Three of its
  modules are outside that folder: its two indexes, `src/index.ts` and `src/ci/index.ts` (which holds
  `runJobs`), and `src/commitlint.ts` (`commitlintConfig()`).

### Names

An exported name says what it is read alone, in an import or a search across the package:
`ReviewVerdict`, `ReadyVerdict`, `LockVerdict`; `AgentsFile`, `AgentProcess`, the port `Agents`.
A short name stays inside the `domain/` file that defines it. The one exception is the library's
public names, a contract with the scripts that import them: `src/index.ts` exports an area's name
under the public one where the two differ (`AgentReply` as `Reply`).

### Tests

| Kind and level | Name and place | Runs against |
|---|---|---|
| unit, level `unit` | `*.spec.ts` beside the file | nothing real: plain functions, use cases over `memory` adapters, a `Command` over `Command.runWith` |
| adapter, level `adapters` | `*.test.ts` beside the adapter in `packages/lntt/src` | a service CI starts on its own, with no secret: git, the file system and processes in a temp dir |
| adapter on a sandbox, level `sandbox` | `*.sandbox.ts` beside the adapter in `packages/lntt/src` | an external service, on a sandbox account reached with a token (GitHub's `lunette-sandbox`, `LNTT_SANDBOX_*`); with no sandbox named a test skips, saying so, and a sandbox named in part fails the file (the other cases in the header of `board/adapters/github.sandbox.ts`) |
| end-to-end, level `cli` | `packages/lntt/test/<area>/*.test.ts` | the `lntt` binary, or the library as a script imports it |

A file's suffix says what its adapter needs: an adapter whose service CI starts takes `*.test.ts`;
one that reaches an external service with a token takes `*.sandbox.ts`. `adapters` and `sandbox` are
levels of `tests.levels` beside `unit` and `cli`, each with the files of its own glob, so
`lntt check tests` finds each test at exactly one level ([test-checks](./test-checks.md)). Where
each level runs is in [ci](../process/ci.md#the-github-sandbox). The folder rules of Biome apply to
an adapter's code, not to its tests: `*.spec.ts`, `*.test.ts` and `*.sandbox.ts` import what they
test and their harness.

## Consequences

### Positive

- A replaced technology is a new adapter and a layer chosen in the area's `live.ts`: the use
  cases and their specs do not change.
- A reader finds a concern by its folder: the rules in `domain/`, the use case in `app/`, the
  technology in `adapters/`.
- A spec describes the area (a board in this state) instead of a tool's protocol.
- One CLI library: no parser, help text or usage-error handling of `lntt`'s own.

### Negative / accepted risks

- Every command loads Effect and every command's declaration, `lntt get` included: what
  `effect/cli` and the declarations cost at start is accepted.
- More, smaller files and services; a port per need instead of one `Gh`.
- The help's format and some option syntax change with `effect/cli`; end-to-end tests that read
  usage messages change with them.
- The GitHub adapter's tests (`*.sandbox.ts`) need a sandbox and a token that writes to it: they
  run on pushes to `main` alone, so a regression of the adapter shows after the merge; on a pull
  request only the specs over the simulators run for GitHub.

### When to deviate (revisit triggers)

- `lntt get` or `lntt --help`, measured as in [effect-in-lntt](./effect-in-lntt.md), slower
  than a hook can wait.
- A port with a single adapter that no test or plan replaces, whose indirection only costs.
- `effect/cli` unable to express a command `lntt` needs.

## Discarded directions

- **Folders by role at the top** (`domain/board.ts`, `adapters/github/board.ts`). The hexagon is
  visible, but following one command means jumping across the tree.
- **A folder per command with fixed files** (`args.ts`, `logic.ts`, `program.ts`). One file per
  layer says nothing about which port a program reaches or which technology an adapter wraps.
- **Ports shaped by the technology** (`Gh.graphql`, `Git` commands). They tie each use case to
  GitHub and git, which the goals of `lntt` allow to change.
- **A dispatcher and parsers of `lntt`'s own**, with a usage error before Effect loads (what
  [lntt-command](./lntt-command.md#decision) describes today). It saves some tens of
  milliseconds at start, and keeps a parser, help text and error handling per group to
  maintain by hand.
- **`--json` and `--query` as global flags of `lntt`.** A flag of the root command is written
  before the subcommand (`lntt --json board`), which breaks every script and hook that writes it
  after.
- **Adapters as static members of the port** (`BoardStore.github`). The port's file would import
  GitHub, the file system and gh: the most central file would know every technology.
- **End-to-end tests inside each area** (`src/board/test/`). An end-to-end test runs the whole
  binary and often crosses areas, and `src/` would hold files the build must exclude.
