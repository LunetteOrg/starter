// The Commands port: the shell commands of the steps, on the host.

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'
import type * as Scope from 'effect/Scope'

export interface StepCommand {
  argv: string[]
  cwd: string
  // Added to the inherited environment.
  env: Record<string, string>
  // Where its output goes: the terminal, or nowhere.
  output: 'inherit' | 'ignore'
  // Between the SIGTERM to its process group and the SIGKILL, when it is stopped.
  killAfterMs: number
}

export interface RunningCommand {
  // Its process group, its own.
  group: number
  // Its exit code once it ends; 128 when a signal ended it, as a shell reads it.
  exitCode: Effect.Effect<number>
  // Lets go of it: what it started in the background outlives the scope.
  letGo: Effect.Effect<void>
}

// The command could not start: no such program, or no such directory.
export class CommandNotStarted extends Data.TaggedError('CommandNotStarted')<{ message: string }> {}

export class Commands extends Context.Service<
  Commands,
  {
    // Starts a command in a process group of its own, stopped when the scope closes.
    readonly start: (command: StepCommand) => Effect.Effect<RunningCommand, CommandNotStarted, Scope.Scope>
    // Whether a command is on the PATH.
    readonly onPath: (command: string) => Effect.Effect<boolean>
  }
>()('@lntt/lntt/ci/Commands') {}
