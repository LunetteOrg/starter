// `lntt board sync` and `lntt board ready` run as the process's main program: the parsed command
// to its use case (./app/), on the live layers, with the exit code. src/board-cli.ts parses the
// arguments and loads this module when the command runs.

import { env } from 'node:process'
import * as NodeFileSystem from '@effect/platform-node-shared/NodeFileSystem'
import * as NodePath from '@effect/platform-node-shared/NodePath'
import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { ProjectConfigLive } from '../config/load.ts'
import { exit } from '../exit.ts'
import { GhLive } from '../gh/gh.ts'
import { runCommand } from '../run-command.ts'
import { SpawnerLive } from '../spawner.ts'
import { BoardStoreGitHub } from './adapters/github.ts'
import { assessReady } from './app/ready.ts'
import { syncBoard } from './app/sync.ts'

// A command as board-cli.ts parsed it.
export type BoardCommand = { kind: 'sync'; mode: 'dry run' | 'apply' | 'check' } | { kind: 'ready'; apply: boolean }

// A command's exit code: 0, 1 for a board that differs (--check) or any expected failure, said by
// its message.
export const command = (parsed: BoardCommand) =>
  (parsed.kind === 'sync' ? syncBoard(parsed.mode) : assessReady(parsed.apply)).pipe(
    Effect.as(0),
    Effect.catchTag('BoardFailed', (error) =>
      Effect.as(Console.error(`lntt board ${parsed.kind}: ${error.message}`), 1),
    ),
  )

// The services on the machine. GITHUB_REPOSITORY, when the session names one, is the repository
// the Ready check speaks for.
const Live = Layer.mergeAll(
  BoardStoreGitHub(env.GITHUB_REPOSITORY ? { repository: env.GITHUB_REPOSITORY } : {}).pipe(Layer.provide(GhLive)),
  ProjectConfigLive,
).pipe(Layer.provide(Layer.mergeAll(SpawnerLive, NodeFileSystem.layer, NodePath.layer)))

// Runs a command as the process's main program (src/run-command.ts): its exit code.
export function runBoard(parsed: BoardCommand): Promise<never> {
  return runCommand(command(parsed).pipe(Effect.map(exit), Effect.provide(Live)))
}
