// The ci area's live layers: the commit and the provider's files in this clone, the circleci CLI,
// the steps' commands, the machine and the ci:local lock on it, for `lntt ci local`
// (./cli/local.ts loads this module with import() when it runs); the commands and the machine
// alone, for the library's run of a plan (./index.ts); GitHub, the boards, the clone's history and
// the event, for `lntt ci candidate` and `lntt ci proved`.
//
// The machine's facts and the environment are read here, at the edge: LNTT_CI_LOCK_DIR and
// XDG_CACHE_HOME (where the lock is), LNTT_CI_LOCK_POLL_MS (how often a waiter looks at it); the
// variables of a run in GitHub Actions, GH_TOKEN and PROJECTS_GH_TOKEN, the Projects token.

import { availableParallelism, homedir, hostname, loadavg } from 'node:os'
import { env, stdout, version } from 'node:process'
import * as Layer from 'effect/Layer'
import { ReadyBoardGitHub } from '../board/adapters/ready-board-github.ts'
import { BranchBaseGit } from '../branch/adapters/branch-base-git.ts'
import { ProjectConfigLive } from '../config/live.ts'
import { FsLive } from '../platform/fs.ts'
import { GhLive, ghWith } from '../platform/gh.ts'
import { GitLive } from '../platform/git.ts'
import { SpawnerLive } from '../platform/process.ts'
import { CandidateBoardGitHub } from './adapters/candidate-board-github.ts'
import { CandidateRepositoryGitHub } from './adapters/candidate-repository-github.ts'
import { CiFilesDisk } from './adapters/ci-files-disk.ts'
import { CiLockFilesDisk } from './adapters/ci-lock-files-disk.ts'
import { CiProcessesNode } from './adapters/ci-processes-node.ts'
import { CircleCiCli } from './adapters/circleci-cli.ts'
import { CommandsProcess } from './adapters/commands-process.ts'
import { LocalCommitGit } from './adapters/commit-git.ts'
import { gitAuthEnv, HistoryGit } from './adapters/history-git.ts'
import { MachineNode } from './adapters/machine-node.ts'
import { ProvedRunsGitHub } from './adapters/proved-runs-github.ts'
import { SignalsNode } from './adapters/signals-node.ts'
import { TriggerActions } from './adapters/trigger-actions.ts'
import { pickBoard } from './domain/candidate.ts'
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
    LocalCommitGit.pipe(Layer.provide(BranchBaseGit), Layer.provide(Layer.mergeAll(GitLive, GhLive))),
    CiFilesDisk,
    CircleCiCli,
    LockLive,
  ).pipe(Layer.provide(Layer.mergeAll(SpawnerLive, FsLive))),
)

// The repository the run is about, when the session names one.
const repository = env.GITHUB_REPOSITORY ? { repository: env.GITHUB_REPOSITORY } : {}

const TriggerLive = TriggerActions({
  eventPath: env.GITHUB_EVENT_PATH,
  eventName: env.GITHUB_EVENT_NAME,
  sha: env.GITHUB_SHA,
  refName: env.GITHUB_REF_NAME,
  workflowRef: env.GITHUB_WORKFLOW_REF,
  actions: Boolean(env.GITHUB_ACTIONS),
})

// gh with the repository's token; the boards' client, gh with the Projects token in a workflow that
// has one, none in a workflow without it, the operator's own gh in a terminal; git on the clone,
// authenticated through its environment in Actions. A dry run prints the writes and the push
// instead of making them.
export const CandidateLive = ({ dryRun }: { dryRun: boolean }) => {
  const printing = dryRun ? { dryRun: (line: string) => void stdout.write(`${line}\n`) } : {}
  const gh = ghWith(printing)
  const projects =
    pickBoard(env.PROJECTS_GH_TOKEN, Boolean(env.GITHUB_ACTIONS), gh, (token) => ghWith({ token, ...printing })) ?? null
  return Layer.mergeAll(
    CandidateRepositoryGitHub(repository).pipe(Layer.provide(gh)),
    CandidateBoardGitHub(projects),
    ReadyBoardGitHub(projects).pipe(Layer.provide(gh)),
    HistoryGit({ env: gitAuthEnv(env), ...printing }),
    TriggerLive,
    ProjectConfigLive,
  ).pipe(Layer.provide(Layer.mergeAll(SpawnerLive, FsLive)))
}

export const ProvedLive = Layer.mergeAll(
  ProvedRunsGitHub.pipe(Layer.provide(GhLive)),
  CandidateRepositoryGitHub(repository).pipe(Layer.provide(GhLive)),
  HistoryGit(),
  TriggerLive,
).pipe(Layer.provide(Layer.mergeAll(SpawnerLive, FsLive)))
