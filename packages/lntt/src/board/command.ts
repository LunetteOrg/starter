// `lntt board sync` and `lntt board ready` on Effect (docs/adr/effect-in-lntt.md). src/board-cli.ts
// parses the arguments and loads this module when the command runs.
//
// The logic reaches the machine only through services: GitHub (Gh), the project's configuration
// (ProjectConfig), the clock (the pause between two writes, which a spec moves with TestClock), the
// terminal (Console). src/board/command.spec.ts runs it on in-memory layers.

import { env } from 'node:process'
import * as NodeFileSystem from '@effect/platform-node-shared/NodeFileSystem'
import * as NodePath from '@effect/platform-node-shared/NodePath'
import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { ProjectConfig, ProjectConfigLive } from '../config/load.ts'
import { getValue } from '../config/project.ts'
import { exit } from '../exit.ts'
import { GhLive } from '../gh/gh.ts'
import { runCommand } from '../run-command.ts'
import { SpawnerLive } from '../spawner.ts'
import { BoardStoreGitHub } from './adapters/github.ts'
import {
  type BoardConfig,
  type BoardRef,
  describeStep,
  type Manual,
  planBoard,
  type Removal,
  removalKey,
} from './domain/plan.ts'
import { holdsLine, type ProjectIssue, type ReadyRules, readyRules } from './domain/ready.ts'
import { BoardFailed, BoardStore, planned } from './ports/board-store.ts'

// A command as board-cli.ts parsed it.
export type BoardCommand = { kind: 'sync'; mode: 'dry run' | 'apply' | 'check' } | { kind: 'ready'; apply: boolean }

// What `pick` reads of the project's configuration (the defaults with no file); one that does not
// validate, or a key `pick` finds missing, is a BoardFailed.
const configured = <A>(pick: (data: Record<string, unknown>) => A) =>
  Effect.flatMap(ProjectConfig, (config) => config.data).pipe(
    Effect.flatMap((data) => Effect.try({ try: () => pick(data), catch: (cause) => cause })),
    Effect.mapError((cause) => new BoardFailed({ message: cause instanceof Error ? cause.message : String(cause) })),
  )

const lines = (text: string) => Effect.forEach(text.replace(/\n$/, '').split('\n'), (line) => Console.log(line))

const printManual = (manual: Manual[]) => {
  if (manual.length === 0) return Effect.void
  const entry = (m: Manual) =>
    `  ${m.what}: ${m.why}\n${m.url ? `    ${m.url}\n` : ''}${m.steps.map((s, i) => `    ${i + 1}. ${s}\n`).join('')}`
  return lines(`by hand, in GitHub's UI:\n${manual.map(entry).join('')}`)
}

// The plan from the board as read: planned once to learn which removals it has, whose counts
// are read only then, and again with them. It holds because planBoard lists the same removals
// whatever the counts: a count only enters the text of a manual entry. Any failure ends the run
// with the store's message.
const planOf = (board: BoardConfig, ref: BoardRef) =>
  Effect.gen(function* () {
    const store = yield* BoardStore
    const state = yield* store.read(ref)
    const removals: Removal[] = []
    yield* planned(() =>
      planBoard(board, state, (what) => {
        removals.push(what)
        return 0
      }),
    )
    const counts = removals.length > 0 ? yield* store.countHolders(state, removals) : new Map<string, number>()
    const plan = yield* planned(() => planBoard(board, state, (what) => counts.get(removalKey(what)) ?? 0))
    return { state, ...plan }
  }).pipe(Effect.mapError((error) => new BoardFailed({ message: `reading the board: ${error.message}` })))

const sync = Effect.fnUntraced(function* (mode: 'dry run' | 'apply' | 'check') {
  const { board, project } = yield* configured((data) => ({
    board: getValue(data, 'board') as BoardConfig,
    project: getValue(data, 'board.github.project') as BoardRef & { title?: string },
  }))
  const { state, steps, manual } = yield* planOf(board, project)
  const title = project.title ? ` (${project.title})` : ''
  yield* Console.log(`lntt board sync: ${project.owner} project ${project.number}${title}, ${mode}`)
  yield* lines(steps.length ? steps.map((s) => `  ${describeStep(s)}`).join('\n') : '  nothing to change')

  if (mode !== 'apply') {
    yield* printManual(manual)
    if (mode === 'check' && (steps.length || manual.length)) {
      return yield* new BoardFailed({
        message: `the board differs from the configuration: ${steps.length} changes, ${manual.length} by hand`,
      })
    }
    if (mode === 'dry run' && steps.length) yield* Console.log('run with --apply to make these changes')
    return 0
  }

  const store = yield* BoardStore
  for (const [i, step] of steps.entries()) {
    yield* store
      .apply(state, step)
      .pipe(
        Effect.catch((error) =>
          Effect.andThen(
            printManual(manual),
            Effect.fail(
              new BoardFailed({ message: `${describeStep(step)}: ${error.message}\napplied ${i} changes before it` }),
            ),
          ),
        ),
      )
  }
  if (steps.length) yield* Console.log(`applied ${steps.length} changes`)
  // Read back: every change must show, or the run says what still differs.
  const after = yield* planOf(board, project)
  if (after.steps.length) {
    return yield* new BoardFailed({
      message:
        `still differs after --apply:\n${after.steps.map((s) => `  ${describeStep(s)}`).join('\n')}\n` +
        '(a read right after a write can lag: run it again before changing anything)',
    })
  }
  yield* printManual(after.manual)
  return 0
})

const printReady = (issues: ProjectIssue[]) =>
  Effect.gen(function* () {
    const of = (kind: ProjectIssue['verdict']['kind']) => issues.filter((issue) => issue.verdict.kind === kind)
    const head = (issue: ProjectIssue) => `#${issue.number} ${issue.title}`
    const section = (title: string, group: ProjectIssue[], line: (issue: ProjectIssue) => string) =>
      group.length > 0 ? lines(`  ${title}:\n${group.map((issue) => `    ${line(issue)}`).join('\n')}`) : Effect.void
    yield* section('Ready-eligible', of('eligible'), head)
    yield* section('not yet', of('missing'), (issue) =>
      issue.verdict.kind === 'missing' ? `${head(issue)}: missing ${issue.verdict.missing.join(', ')}` : head(issue),
    )
    yield* section('picked up through their sub-issues', of('holds'), (issue) =>
      issue.verdict.kind === 'holds' ? `${head(issue)}: ${holdsLine(issue.verdict.open)}` : head(issue),
    )
    if (issues.length === 0) yield* Console.log('  no issue at the first status')
  })

const ready = Effect.fnUntraced(function* (parsed: Extract<BoardCommand, { kind: 'ready' }>) {
  const rules: ReadyRules | null = yield* configured(readyRules)
  if (!rules) {
    return yield* new BoardFailed({
      message: 'nothing to check: it reads a GitHub board with board.github.project and board.fields.status',
    })
  }
  const store = yield* BoardStore
  const repo = yield* store.repository.pipe(
    Effect.mapError((error) => new BoardFailed({ message: `reading the repository: ${error.message}` })),
  )
  const read = store
    .atFirstStatus(rules, repo)
    .pipe(Effect.mapError((error) => new BoardFailed({ message: `reading the board: ${error.message}` })))
  const { project, status } = rules
  const title = project.title ? ` (${project.title})` : ''
  const issues = yield* read
  yield* Console.log(
    `lntt board ready: ${project.owner} project ${project.number}${title}, ${repo}, ${parsed.apply ? 'apply' : 'dry run'}`,
  )
  yield* printReady(issues)
  const eligible = issues.filter((issue) => issue.verdict.kind === 'eligible')
  if (!parsed.apply) {
    if (eligible.length > 0) yield* Console.log(`run with --apply to move these to ${status.ready}`)
    return 0
  }
  for (const [i, issue] of eligible.entries()) {
    yield* store
      .moveToReady(issue.target)
      .pipe(
        Effect.mapError(
          (error) => new BoardFailed({ message: `#${issue.number}: ${error.message}\nmoved ${i} before it` }),
        ),
      )
  }
  if (eligible.length > 0) {
    yield* Console.log(`moved ${eligible.length} issue${eligible.length === 1 ? '' : 's'} to ${status.ready}`)
    // Read back: every move must show, or the run says what did not.
    const after = new Set((yield* read).map((issue) => issue.number))
    const still = eligible.filter((issue) => after.has(issue.number))
    if (still.length > 0) {
      return yield* new BoardFailed({
        message:
          `still at ${status.initial} after --apply: ${still.map((issue) => `#${issue.number}`).join(', ')}\n` +
          '(a read right after a write can lag: run it again before changing anything)',
      })
    }
  }
  return 0
})

// A command's exit code: 0, 1 for a board that differs (--check) or any expected failure, said by
// its message.
export const command = (parsed: BoardCommand) =>
  (parsed.kind === 'sync' ? sync(parsed.mode) : ready(parsed)).pipe(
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
