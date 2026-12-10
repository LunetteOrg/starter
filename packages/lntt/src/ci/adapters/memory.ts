// The ci area's ports in memory, for a spec.

import * as Clock from 'effect/Clock'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { Processed } from '../domain/circleci.ts'
import { CiFailed } from '../domain/errors.ts'
import type { Event } from '../domain/event.ts'
import { CiFiles } from '../ports/ci-files.ts'
import { CiLockFiles, CiLockFilesFailed } from '../ports/ci-lock-files.ts'
import { CiProcesses } from '../ports/ci-processes.ts'
import { CircleCi } from '../ports/circleci.ts'
import { CommandNotStarted, Commands, type StepCommand } from '../ports/commands.ts'
import { LocalCommit } from '../ports/local-commit.ts'
import { type Containers, Machine } from '../ports/machine.ts'
import { Signals } from '../ports/signals.ts'
import { parsedWorkflow } from './workflow-parser.ts'

// A commit of feat/x in /repo, src/a.ts changed against origin/main; `answers` replaces what it says.
export const LocalCommitMemory = (answers: Partial<LocalCommit['Service']> = {}) =>
  Layer.succeed(LocalCommit)(
    LocalCommit.of({
      root: Effect.succeed('/repo'),
      uncommitted: Effect.succeed(''),
      repository: Effect.succeed('/repo/.git'),
      base: () => Effect.succeed({ branch: 'main', ref: 'origin/main', warning: null }),
      event: (name, base, options) =>
        Effect.succeed<Event>({
          name,
          base,
          head: 'feat/x',
          sha: 'c0ffee1234',
          baseRef: options?.baseRef ?? `origin/${base}`,
          changed: ['src/a.ts'],
          repository: null,
          defaultBranch: 'main',
        }),
      changedAgainst: () => Effect.succeed(['src/a.ts']),
      ...answers,
    }),
  )

// The provider's files, by their absolute paths; a directory is listed from them.
export const CiFilesMemory = (files: Record<string, string>) =>
  Layer.succeed(CiFiles)(
    CiFiles.of({
      read: (path) => Effect.sync(() => files[path] ?? null),
      list: (dir) =>
        Effect.sync(() => {
          const names = Object.keys(files)
            .filter((path) => path.startsWith(`${dir}/`))
            .map((path) => path.slice(dir.length + 1).split('/')[0] as string)
          return names.length > 0 ? [...new Set(names)] : null
        }),
      workflow: (file, text) =>
        Effect.tryPromise({
          try: () => parsedWorkflow(file, text),
          catch: (error) => new CiFailed({ message: (error as Error).message }),
        }),
    }),
  )

// CircleCI's processing as `process` answers it; what it throws is the refusal.
export const CircleCiMemory = (
  process: (path: string, text: string, parameters: Record<string, unknown>) => Processed,
) =>
  Layer.succeed(CircleCi)(
    CircleCi.of({
      process: (path, text, parameters) =>
        Effect.try({
          try: () => process(path, text, parameters),
          catch: (error) => new CiFailed({ message: (error as Error).message }),
        }),
    }),
  )

// What a command does in memory: it exits with `code` after `delayMs` on the Clock, never exits
// (`hang`), or cannot start (`missing`).
export interface Script {
  code?: number
  delayMs?: number
  hang?: boolean
  missing?: boolean
}

// What was seen of one command: whether its scope released it (when the real one stops its
// process group), and whether it was let go of (its background survives).
export interface SeenCommand extends StepCommand {
  group: number
  released: boolean
  letGo: boolean
}

// The commands `script` answers by their argv; `onPath`, the ones found on the PATH (by default,
// every one). Their groups count from 100.
export function CommandsMemory(
  script: (argv: string[]) => Script = () => ({}),
  onPath: (command: string) => boolean = () => true,
) {
  const seen: SeenCommand[] = []
  const layer = Layer.succeed(Commands)(
    Commands.of({
      start: Effect.fnUntraced(function* (command: StepCommand) {
        const behaviour = script(command.argv)
        if (behaviour.missing) return yield* new CommandNotStarted({ message: `${command.argv[0]}: not found` })
        const record: SeenCommand = { ...command, group: 100 + seen.length, released: false, letGo: false }
        seen.push(record)
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            record.released = true
          }),
        )
        return {
          group: record.group,
          exitCode: behaviour.hang
            ? Effect.never
            : Effect.as(Effect.sleep(Duration.millis(behaviour.delayMs ?? 0)), behaviour.code ?? 0),
          letGo: Effect.sync(() => {
            record.letGo = true
          }),
        }
      }),
      onPath: (command) => Effect.sync(() => onPath(command)),
    }),
  )
  return { seen, layer }
}

// A machine of load 1.0 on 4 cores, where Docker does not answer.
export const MachineMemory = (
  machine: { load?: readonly number[]; cores?: number; containers?: Containers; node?: string } = {},
) =>
  Layer.succeed(Machine)(
    Machine.of({
      load: Effect.succeed(machine.load ?? [1, 1, 1]),
      cores: machine.cores ?? 4,
      containers: Effect.succeed(machine.containers ?? { all: null, testcontainers: null }),
      node: machine.node ?? 'v24.0.0',
    }),
  )

// This process is `self`; `running` and `groups` are the pids and the groups that still run, which
// a spec changes as it goes.
export const CiProcessesMemory = (options: { self: number; running: Set<number>; groups?: Set<number> }) =>
  Layer.succeed(CiProcesses)(
    CiProcesses.of({
      self: options.self,
      host: 'host',
      alive: (pid) => Effect.sync(() => options.running.has(pid)),
      groupAlive: (group) => Effect.sync(() => options.groups?.has(group) ?? false),
    }),
  )

// The lock's files, each with when it was written on the Clock; `failing` names the operation that
// fails and why.
export function CiLockFilesMemory(
  options: { dir?: string; poll?: number; failing?: { on: 'prepare' | 'remove'; message: string } } = {},
) {
  const files = new Map<string, { text: string; mtime: number }>()
  const write = (path: string, text: string) =>
    Effect.map(Clock.currentTimeMillis, (mtime) => void files.set(path, { text, mtime }))
  const create = (path: string, text: string) =>
    Effect.suspend(() => (files.has(path) ? Effect.succeed(false) : Effect.as(write(path, text), true)))
  const failing = (on: 'prepare' | 'remove') =>
    Effect.suspend(() =>
      options.failing?.on === on
        ? Effect.fail(new CiLockFilesFailed({ message: options.failing.message }))
        : Effect.void,
    )
  const layer = Layer.succeed(CiLockFiles)(
    CiLockFiles.of({
      dir: options.dir ?? '/cache/lntt',
      poll: options.poll,
      prepare: () => failing('prepare'),
      read: (path) => Effect.sync(() => files.get(path)?.text ?? null),
      modified: (path) => Effect.sync(() => files.get(path)?.mtime ?? null),
      claim: create,
      publish: create,
      replace: write,
      remove: (path) =>
        Effect.andThen(
          failing('remove'),
          Effect.sync(() => void files.delete(path)),
        ),
      removeIf: Effect.fnUntraced(function* (path, stale) {
        const file = files.get(path)
        if (!file) return false
        files.delete(path)
        const gone = yield* stale({ text: file.text, modified: file.mtime })
        if (!gone && !files.has(path)) files.set(path, file)
        return gone
      }),
    }),
  )
  return {
    files,
    layer,
    put: write,
    text: (path: string) => files.get(path)?.text,
  }
}

// No signal comes.
export const SignalsMemory = Layer.succeed(Signals)(Signals.of({ stopping: (effect) => effect }))
