// `lntt board ready`: the issues of the repository at the board's first status, each
// Ready-eligible or with what is missing (../domain/ready.ts), and with `apply` the eligible ones
// moved to the ready status through the BoardStore port, then the board read back. It asks only
// for ports: BoardStore, ProjectConfig and Effect's Console.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { holdsLine, type ProjectIssue, type ReadyRules, readyRules } from '../domain/ready.ts'
import { BoardFailed, BoardStore } from '../ports/board-store.ts'
import { configured } from './configured.ts'
import { lines } from './report.ts'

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

export const assessReady = Effect.fnUntraced(function* (apply: boolean) {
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
    `lntt board ready: ${project.owner} project ${project.number}${title}, ${repo}, ${apply ? 'apply' : 'dry run'}`,
  )
  yield* printReady(issues)
  const eligible = issues.filter((issue) => issue.verdict.kind === 'eligible')
  if (!apply) {
    if (eligible.length > 0) yield* Console.log(`run with --apply to move these to ${status.ready}`)
    return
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
})
