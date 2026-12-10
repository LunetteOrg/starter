// The ci area's live layers: the commit and the provider's files in this clone, the circleci CLI,
// the steps' commands, the machine and the ci:local lock on it, for `lntt ci local`
// (./cli/local.ts loads this module with import() when it runs); the commands and the machine
// alone, for the library's run of a plan (./index.ts).
//
// The machine's facts and the environment are read here, at the edge: LNTT_CI_LOCK_DIR and
// XDG_CACHE_HOME (where the lock is), LNTT_CI_LOCK_POLL_MS (how often a waiter looks at it).

import { availableParallelism, homedir, hostname, loadavg } from 'node:os'
import { env, version } from 'node:process'
import * as Layer from 'effect/Layer'
import { ProjectConfigLive } from '../config/live.ts'
import { FsLive } from '../platform/fs.ts'
import { GhLive } from '../platform/gh.ts'
import { GitLive } from '../platform/git.ts'
import { SpawnerLive } from '../platform/process.ts'
import { CiFilesDisk } from './adapters/ci-files-disk.ts'
import { CiLockFilesDisk } from './adapters/ci-lock-files-disk.ts'
import { CiProcessesNode } from './adapters/ci-processes-node.ts'
import { CircleCiCli } from './adapters/circleci-cli.ts'
import { CommandsProcess } from './adapters/commands-process.ts'
import { LocalCommitGit } from './adapters/commit-git.ts'
import { MachineNode } from './adapters/machine-node.ts'
import { SignalsNode } from './adapters/signals-node.ts'
import { lockDir, pollInterval } from './domain/lock.ts'

export const StepsLive = Layer.mergeAll(
  CommandsProcess,
  MachineNode({ load: loadavg, cores: availableParallelism(), node: version }),
).pipe(Layer.provide(SpawnerLive))

const LockLive = CiLockFilesDisk({ dir: lockDir(env, homedir()), poll: pollInterval(env) }).pipe(
  Layer.provideMerge(CiProcessesNode(hostname())),
)

export const LocalLive = Layer.mergeAll(
  StepsLive,
  ProjectConfigLive,
  SignalsNode,
  Layer.mergeAll(
    LocalCommitGit.pipe(Layer.provide(Layer.mergeAll(GitLive, GhLive))),
    CiFilesDisk,
    CircleCiCli,
    LockLive,
  ).pipe(Layer.provide(Layer.mergeAll(SpawnerLive, FsLive))),
)
