// The refs area's live layers: the titles on GitHub and the remotes on git (RefTitlesGitHub), the
// cache in the git directory (RefCacheFiles), and stdin, over Node's processes and file system.
// `lntt refs` loads this module with import() when it runs (./cli/refs.ts).
//
// refsOverRun is the same adapters with git and gh run through a RefsRun, the cache on this
// machine's file system: what the library's resolveRefs (src/index.ts) runs on.

import * as NodeFileSystem from '@effect/platform-node-shared/NodeFileSystem'
import * as NodeStdio from '@effect/platform-node-shared/NodeStdio'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as PlatformError from 'effect/PlatformError'
import { ChildProcessSpawner } from 'effect/process'
import * as Sink from 'effect/Sink'
import * as Stream from 'effect/Stream'
import { FsLive } from '../platform/fs.ts'
import { GhLive } from '../platform/gh.ts'
import { GitLive } from '../platform/git.ts'
import { SpawnerLive } from '../platform/process.ts'
import { StdinLive } from '../platform/stdin.ts'
import { RefCacheFiles } from './adapters/cache-files.ts'
import { RefTitlesGitHub } from './adapters/github.ts'
import { GH_TIMEOUT_MS, type RefsRun } from './domain/refs.ts'

const adapters = Layer.mergeAll(RefTitlesGitHub, RefCacheFiles).pipe(Layer.provide(Layer.mergeAll(GitLive, GhLive)))

export const RefsLive = Layer.mergeAll(adapters, StdinLive).pipe(
  Layer.provide(Layer.mergeAll(SpawnerLive, FsLive, NodeStdio.layer)),
)

const encode = (text: string) => new TextEncoder().encode(text)

// Effect's ChildProcessSpawner over a RefsRun, which runs a command to its end with the timeout:
// its answer is the process's output and exit code; a command missing (`code` ENOENT) is the
// spawner's NotFound, any other rejection (a timeout) a failure to run.
export function spawnerOver(run: RefsRun) {
  return ChildProcessSpawner.make((command) =>
    Effect.gen(function* () {
      if (command._tag !== 'StandardCommand') return yield* Effect.die('a piped command')
      const name = command.command
      const answer = yield* Effect.tryPromise({
        try: () => run(name, command.args.map(String), GH_TIMEOUT_MS),
        catch: (cause) =>
          PlatformError.systemError({
            _tag: (cause as { code?: unknown })?.code === 'ENOENT' ? 'NotFound' : 'Unknown',
            module: 'ChildProcess',
            method: 'spawn',
            pathOrDescriptor: name,
            description: cause instanceof Error ? cause.message : String(cause),
          }),
      })
      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(0),
        exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(answer.exitCode)),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        stdin: Sink.drain,
        stdout: Stream.make(encode(answer.stdout)),
        stderr: Stream.make(encode(answer.stderr)),
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void),
      })
    }),
  )
}

export const refsOverRun = (run: RefsRun) =>
  adapters.pipe(
    Layer.provide(NodeFileSystem.layer),
    Layer.provide(Layer.succeed(ChildProcessSpawner.ChildProcessSpawner)(spawnerOver(run))),
  )
