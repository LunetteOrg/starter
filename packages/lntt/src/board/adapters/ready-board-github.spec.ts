import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { Gh, GhError } from '../../platform/gh.ts'
import type { ReadyRules } from '../domain/ready.ts'
import { ReadyBoard } from '../ports/ready-board.ts'
import { ReadyBoardGitHub } from './ready-board-github.ts'

const RULES: ReadyRules = {
  project: { owner: 'o', ownerType: 'organization', number: 1 },
  status: { name: 'Stato', initial: 'Nuova', ready: 'Pronta' },
  priority: { name: 'Priority', onIssue: false },
  size: { name: 'Size', onIssue: false },
  types: { known: ['Feature', 'Task'], children: ['Task'], standalone: [] },
  subIssues: true,
  blockedBy: true,
}

const REFUSED = 'Resource not accessible by integration'
const node = (number: number, state: string, repo = 'o/r') => ({ number, state, repository: { nameWithOwner: repo } })
const data = (issue: unknown) => JSON.stringify({ data: { repository: { issue } } })

// What the repository's token reads of #486: its facts, over `over`.
const facts = (over: object = {}) =>
  data({
    number: 486,
    title: 't',
    state: 'OPEN',
    repository: { nameWithOwner: 'o/r' },
    issueType: { name: 'Task' },
    parent: { number: 1 },
    subIssuesSummary: { total: 0, completed: 0 },
    blockedBy: { pageInfo: { hasNextPage: false }, nodes: [node(69, 'CLOSED')] },
    ...over,
  })

// What the Projects token reads: its item on Project `project`, both fields set.
const item = (project = 1, size: object | null = { __typename: 'ProjectV2ItemFieldSingleSelectValue' }) =>
  data({
    projectItems: {
      nodes: [
        {
          id: 'I_486',
          isArchived: false,
          status: { name: 'Nuova' },
          f0: { __typename: 'ProjectV2ItemFieldSingleSelectValue' },
          f1: size,
          project: {
            id: 'PVT',
            number: project,
            owner: { login: 'o' },
            field: {
              id: 'F',
              options: [
                { id: 'a', name: 'Nuova' },
                { id: 'b', name: 'Pronta' },
              ],
            },
          },
        },
      ],
    },
  })

// A client of gh that answers every read with `said`, or fails with the Error it is.
function client(said: string | Error) {
  const calls: { args: string[]; write: boolean }[] = []
  const layer = Gh.over((args, { write } = {}) =>
    Effect.suspend(() => {
      calls.push({ args, write: write === true })
      return said instanceof Error
        ? Effect.fail(new GhError({ args, output: said.message }))
        : Effect.succeed(write ? '{}' : said)
    }),
  )
  return { calls, layer }
}

const over = (repository: string | Error, projects: string | Error | null = item()) => {
  const gh = client(repository)
  const board = projects === null ? null : client(projects)
  return { gh, board, layer: ReadyBoardGitHub(board?.layer ?? null).pipe(Layer.provide(gh.layer)) }
}

const issue = (rules = RULES) => Effect.flatMap(ReadyBoard, (board) => board.issue(rules, 'o/r', 486))
const waiting = Effect.flatMap(ReadyBoard, (board) => board.waitingOn('o/r', 69))

describe('ReadyBoardGitHub', () => {
  it.effect("who waits on an issue, with the repository's token: the open issues of this repository", () => {
    const nodes = [node(486, 'OPEN'), node(2, 'CLOSED'), node(3, 'OPEN', 'o/other')]
    const b = over(data({ state: 'CLOSED', blocking: { pageInfo: { hasNextPage: true }, nodes } }))
    return Effect.gen(function* () {
      assert.deepStrictEqual(yield* waiting, { closed: true, blocked: [486], more: true })
      assert.deepStrictEqual(b.board?.calls, [])
    }).pipe(Effect.provide(b.layer))
  })

  it.effect('an issue is its facts from one token and its item from the other', () => {
    const b = over(facts())
    return Effect.gen(function* () {
      const { verdict, status, target } = yield* issue()
      assert.deepStrictEqual([verdict, status], [{ kind: 'eligible' }, 'Nuova'])
      assert.deepStrictEqual(target, { project: 'PVT', item: 'I_486', field: 'F', option: 'b' })
      assert.deepStrictEqual([b.gh.calls.length, b.board?.calls.length], [1, 1])
      assert.include(b.board?.calls[0]?.args.join(' ') ?? '', 'projectItems')
    }).pipe(Effect.provide(b.layer))
  })

  it.effect('what is missing comes from both reads; an issue on another Project only has no target', () =>
    Effect.gen(function* () {
      const blockedBy = { pageInfo: { hasNextPage: false }, nodes: [node(5, 'OPEN')] }
      const missing = yield* issue().pipe(Effect.provide(over(facts({ blockedBy }), item(1, null)).layer))
      assert.deepStrictEqual(missing.verdict, { kind: 'missing', missing: ['Size', 'open blocker #5'] })
      const elsewhere = yield* issue().pipe(Effect.provide(over(facts(), item(9)).layer))
      assert.deepStrictEqual([elsewhere.status, elsewhere.target], [null, null])
    }),
  )

  it.effect('the move is one write, with the Projects token', () => {
    const b = over(facts())
    return Effect.gen(function* () {
      yield* (yield* ReadyBoard).moveToReady({ project: 'PVT', item: 'I', field: 'F', option: 'b' })
      assert.deepStrictEqual(b.gh.calls, [])
      assert.strictEqual(b.board?.calls[0]?.write, true)
      assert.deepStrictEqual(b.board?.calls[0]?.args.slice(4), [
        ...['-f', 'project=PVT', '-f', 'item=I', '-f', 'field=F', '-f', 'option=b'],
      ])
    }).pipe(Effect.provide(b.layer))
  })

  it.effect('a refused token and a status the Project does not have are refusals, for a person to set right', () =>
    Effect.gen(function* () {
      const token = yield* Effect.flip(issue()).pipe(Effect.provide(over(facts(), new Error(REFUSED)).layer))
      assert.deepStrictEqual([token._tag, token.message], ['ReadyBoardRefused', `gh api graphql failed: ${REFUSED}`])
      const other = { ...RULES, status: { ...RULES.status, ready: 'Mancante' } }
      const status = yield* Effect.flip(issue(other)).pipe(Effect.provide(over(facts()).layer))
      assert.strictEqual(status._tag, 'ReadyBoardRefused')
      assert.match(status.message, /"Mancante" is not an option of Stato \(Nuova, Pronta\)/)
    }),
  )

  it.effect("the repository's token refused: a refusal of the issue, a failure of who waits", () =>
    Effect.gen(function* () {
      const { layer } = over(new Error(REFUSED))
      assert.strictEqual((yield* Effect.flip(issue()).pipe(Effect.provide(layer)))._tag, 'ReadyBoardRefused')
      const who = yield* Effect.flip(waiting).pipe(Effect.provide(layer))
      assert.deepStrictEqual([who._tag, who.message], ['ReadyBoardFailed', `gh api graphql failed: ${REFUSED}`])
    }),
  )

  it.effect('an answer of another shape, or any other error, is a failure naming the issue or the call', () =>
    Effect.gen(function* () {
      const who = yield* Effect.flip(waiting).pipe(Effect.provide(over('{"data":{}}').layer))
      assert.match(who.message, /^who waits on #69: an answer of another shape/)
      const shape = yield* Effect.flip(issue()).pipe(Effect.provide(over('{"data":{}}').layer))
      assert.strictEqual(shape._tag, 'ReadyBoardFailed')
      assert.match(shape.message, /^#486 on the board: an answer of another shape/)
      const down = yield* Effect.flip(issue()).pipe(Effect.provide(over(facts(), new Error('HTTP 502')).layer))
      assert.deepStrictEqual([down._tag, down.message], ['ReadyBoardFailed', 'gh api graphql failed: HTTP 502'])
    }),
  )

  it.effect('without the Projects token the board is not reachable', () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* ReadyBoard).reachable, false)
      assert.strictEqual((yield* Effect.flip(issue()))._tag, 'ReadyBoardRefused')
    }).pipe(Effect.provide(over(facts(), null).layer)),
  )
})
