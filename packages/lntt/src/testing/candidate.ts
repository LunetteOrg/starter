// The candidate automation's steps (src/ci/app/steps/) run for a spec over the GitHub adapters, with a
// gh that answers its arguments from a record, the way a test of the automation has always written
// GitHub (a read answered by the first key its command line holds, a write recorded). A step runs
// to its end; its failure is thrown with its message. Not published:
// tsconfig.build.json leaves src/testing/ out.

import * as Cause from 'effect/Cause'
import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import { ReadyBoardGitHub } from '../board/adapters/ready-board-github.ts'
import type { ReadyBoard } from '../board/ports/ready-board.ts'
import { CandidateBoardGitHub } from '../ci/adapters/candidate-board-github.ts'
import { CandidateRepositoryGitHub } from '../ci/adapters/candidate-repository-github.ts'
import * as Candidate from '../ci/app/candidate.ts'
import { announce as announceStep } from '../ci/app/steps/announce.ts'
import { setBoardStatus as boardStatusStep } from '../ci/app/steps/board-status.ts'
import { carryOver as carryOverStep } from '../ci/app/steps/carry-over.ts'
import { closeCandidateIssues as closeStep } from '../ci/app/steps/close-issues.ts'
import { follow as followStep } from '../ci/app/steps/follow.ts'
import { readyAfterMerge as readyStep } from '../ci/app/steps/ready-after-merge.ts'
import { record as recordStep } from '../ci/app/steps/record.ts'
import { retarget as retargetStep } from '../ci/app/steps/retarget.ts'
import type { CandidateRun } from '../ci/app/steps/run.ts'
import { sweep as sweepStep } from '../ci/app/steps/sweep.ts'
import type { CandidateConfig } from '../ci/domain/candidate-config.ts'
import type { CandidateBoard } from '../ci/ports/candidate-board.ts'
import type { CandidateRepository } from '../ci/ports/candidate-repository.ts'
import { History } from '../ci/ports/history.ts'
import { GhError, Gh as GhService } from '../platform/gh.ts'

// gh as a test writes it: its stdout for a command line, a write recorded.
export interface Gh {
  read: (args: string[]) => string
  write: (args: string[], input?: string) => string
}

// A run with its clients: the repository's gh, the Projects token's; `clone`, whether it can follow,
// on `history`.
export interface Run {
  gh: Gh
  board?: Gh
  clone?: boolean
  history?: Layer.Layer<History>
  repo: string
  config: CandidateConfig
  log: (line: string) => void
}

const ghOver = (client: Gh) =>
  GhService.over((args, { input, write } = {}) =>
    Effect.try({
      try: () => (write ? client.write(args, input) : client.read(args)),
      catch: (error) => new GhError({ args, output: (error as Error).message }),
    }),
  )

// A history that must not be asked: the candidate follows nothing in these specs.
const noHistory = Layer.succeed(History)(
  History.of(
    new Proxy({} as History['Service'], {
      get: (_, name) => {
        throw new Error(`unexpected history ${String(name)}`)
      },
    }),
  ),
)

type Ports = CandidateRepository | CandidateBoard | ReadyBoard | History

const provided = <A>(step: Effect.Effect<A, unknown, Ports>, run: Run) => {
  const gh = ghOver(run.gh)
  const board = run.board ? ghOver(run.board) : null
  const layer = Layer.mergeAll(
    CandidateRepositoryGitHub().pipe(Layer.provide(gh)),
    CandidateBoardGitHub(board),
    ReadyBoardGitHub(board).pipe(Layer.provide(gh)),
    run.history ?? noHistory,
  )
  return step.pipe(Effect.provide(layer), Effect.provideService(Console.Console, { ...console, log: run.log }))
}

// A step's value, or its failure thrown.
function settled<A>(exit: Exit.Exit<A, unknown>): A {
  if (Exit.isSuccess(exit)) return exit.value
  throw Cause.squash(exit.cause)
}

const runOf = (run: Run): CandidateRun => ({ repo: run.repo, config: run.config, clone: run.clone === true })

// A step of the automation, taking a test's run.
const step =
  <Args extends unknown[], A>(of: (run: CandidateRun, ...args: Args) => Effect.Effect<A, unknown, Ports>) =>
  (run: Run, ...args: Args): A =>
    settled(Effect.runSyncExit(provided(of(runOf(run), ...args), run)))

// The follow step, on the run's history: git's, so it takes its time.
export const follow = async (run: Run) =>
  settled(await Effect.runPromiseExit(provided(followStep({ ...runOf(run), clone: true }), run)))

export const retarget = step(retargetStep)
export const carryOver = step(carryOverStep)
export const setBoardStatus = step(boardStatusStep)
export const closeCandidateIssues = step(closeStep)
export const announce = step(announceStep)
export const record = step(recordStep)
export const sweep = step(sweepStep)
export const readyAfterMerge = step(readyStep)
export const candidateMerged = step(Candidate.candidateMerged)
export const handle = step(Candidate.handle)
export const handlePush = step(Candidate.handlePush)

// The same dry run as `lntt ci candidate --dry-run`'s: a write printed, never made.
export function dryGh(client: Gh, log: (line: string) => void): Gh {
  return {
    read: client.read,
    write: (args, input) => {
      log(`[dry-run] gh ${args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ')}`)
      if (input !== undefined) log(`[dry-run] stdin:\n${input}`)
      return ''
    },
  }
}
