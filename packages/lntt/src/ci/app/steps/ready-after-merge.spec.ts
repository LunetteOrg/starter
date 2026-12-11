import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import type { IssueOnBoard, ReadyRules, ReadyVerdict } from '../../../board/domain/ready.ts'
import { automation, candidateConfig } from '../../../testing/candidate.ts'
import { memoryPullRequest } from '../../adapters/candidate-memory.ts'
import { candidateBody, recordMerges } from '../../domain/candidate-body.ts'
import { readyMarker } from '../../domain/ready-report.ts'
import { readyAfterMerge } from './ready-after-merge.ts'

const RULES: ReadyRules = {
  project: { owner: 'o', ownerType: 'organization', number: 1 },
  status: { name: 'Stato', initial: 'Nuova', ready: 'Pronta' },
  subIssues: true,
  blockedBy: true,
}

const MERGE = memoryPullRequest({
  number: 40,
  headRef: 'candidate/4',
  merged: true,
  body: recordMerges(candidateBody(candidateConfig, 4), [{ number: 70, title: 't', closes: ['#69'] }]),
})
const SQUASHED = { number: 70, baseRef: 'candidate/4', merged: true, body: 'Closes #69' }

// A waiting issue on the board: at the first status and eligible, unless the spec says.
const issue = (number: number, verdict: ReadyVerdict = { kind: 'eligible' }, status: string | null = 'Nuova') =>
  ({
    facts: {
      number,
      title: 't',
      type: 'Task',
      parent: 1,
      openSubIssues: 0,
      blockers: [],
      moreBlockers: false,
      moreFields: false,
      fields: [],
    },
    verdict,
    status,
    target: status === null ? null : { project: 'P', item: `I${number}`, field: 'F', option: 'b' },
  }) satisfies IssueOnBoard

// candidate/4 merged: #69, closed by #70, has `blocked` waiting on it.
const merged = (
  issues: IssueOnBoard[],
  over: {
    blocked?: number[]
    closed?: boolean
    more?: boolean
    refused?: string
    pullRequests?: Array<{ number: number }>
    comments?: string[]
    refuse?: (call: string) => string | undefined
    rules?: ReadyRules | null
    reachable?: boolean
  } = {},
) => {
  const blocked = over.blocked ?? issues.map((i) => i.facts.number)
  const rules = over.rules === undefined ? RULES : over.rules
  const a = automation({
    repository: {
      pullRequests: [{ ...MERGE, comments: over.comments ?? [] }, ...(over.pullRequests ?? [SQUASHED])],
      ...(over.refuse ? { refuse: over.refuse } : {}),
    },
    ready:
      over.reachable === false
        ? null
        : {
            waiting: { 69: { closed: over.closed ?? true, blocked, more: over.more ?? false } },
            issues: Object.fromEntries(issues.map((i) => [i.facts.number, i])),
            ...(over.refused ? { refused: over.refused } : {}),
          },
    config: { ...candidateConfig, ...(rules ? { ready: rules } : {}) },
  })
  return Effect.map(Effect.result(a.on(readyAfterMerge(a.run, MERGE))), (result) => ({
    moved: a.ready.moved,
    said: a.lines.join('\n'),
    asked: a.repository.asked,
    told: a.pullRequest(40).comments.slice(over.comments?.length ?? 0),
    report: result._tag === 'Success' ? result.success : undefined,
    failure: result._tag === 'Failure' ? result.failure.message : null,
  }))
}

const NOTHING = { moved: [], already: [], left: [] }

describe("the Ready check on the candidate's merge", () => {
  it.effect('an issue the merge unblocked moves, with the evidence on the candidate', () =>
    Effect.gen(function* () {
      const a = yield* merged([issue(486)])
      assert.deepStrictEqual(a.report?.moved, [{ number: 486, evidence: '#69 closed by #70' }])
      assert.deepStrictEqual(a.moved, ['I486'])
      assert.strictEqual(a.told.length, 1)
      assert.include(a.told[0] ?? '', readyMarker('candidate/4'))
      assert.match(a.told[0] ?? '', /Moved to Pronta:\n\n- #486: #69 closed by #70\./)
    }),
  )

  it.effect('one that misses a criterion, or holds open sub-issues, stays, and the comment says why', () =>
    Effect.gen(function* () {
      const a = yield* merged([
        issue(486, { kind: 'missing', missing: ['open blocker #5', 'Size'] }),
        issue(33, { kind: 'holds', open: 2 }),
      ])
      assert.deepStrictEqual(a.moved, [])
      assert.match(a.told[0] ?? '', /Left at Nuova:\n\n- #33: holds 2 open sub-issues/)
      assert.match(a.told[0] ?? '', /- #486: missing open blocker #5, Size \(#69 closed by #70\)\./)
    }),
  )

  it.effect('one past the first status, or not on the board, is left alone; one at Ready is reported', () =>
    Effect.gen(function* () {
      const a = yield* merged([
        issue(1, undefined, 'In progress'),
        issue(2, undefined, 'Pronta'),
        issue(3, undefined, null),
      ])
      assert.deepStrictEqual(a.report, { moved: [], already: [{ number: 2, evidence: '#69 closed by #70' }], left: [] })
      assert.deepStrictEqual(a.moved, [])
      assert.notMatch(a.told[0] ?? '', /#[13]:/)
    }),
  )

  it.effect("a blocker no merged pull request names is the candidate's own", () =>
    Effect.gen(function* () {
      const a = yield* merged([issue(486)], { pullRequests: [] })
      assert.deepStrictEqual(a.report?.moved, [{ number: 486, evidence: '#69 closed by #40' }])
    }),
  )

  it.effect('the merged pull requests are only evidence: when they cannot be read the move goes on', () =>
    Effect.gen(function* () {
      const a = yield* merged([issue(486)], {
        refuse: (call) => (call.startsWith('bodies') ? 'HTTP 502\nsecond line' : undefined),
      })
      assert.deepStrictEqual(a.report?.moved, [{ number: 486, evidence: '#69 closed by #40' }])
      assert.match(a.said, /^::notice title=Ready check evidence::.*candidate\/4.*#40: HTTP 502$/m)
    }),
  )

  it.effect('nothing waits, or the blocker is still open: no comment', () =>
    Effect.gen(function* () {
      for (const over of [{ blocked: [] }, { closed: false }]) {
        const a = yield* merged([issue(486)], over)
        assert.deepStrictEqual([a.report, a.told, a.moved], [NOTHING, [], []])
      }
    }),
  )

  it.effect('an issue blocking more than one read holds is a notice, and alone writes no comment', () =>
    Effect.gen(function* () {
      const a = yield* merged([], { more: true })
      assert.match(a.said, /::notice title=Ready check partial::#69 blocks more issues/)
      assert.deepStrictEqual([a.report, a.told], [NOTHING, []])
    }),
  )

  it.effect('a board that refuses the move is a notice, and the run stays green', () =>
    Effect.gen(function* () {
      const a = yield* merged([issue(486)], { refused: 'not accessible\nsecond line' })
      assert.deepStrictEqual(a.report, NOTHING)
      assert.match(a.said, /::notice title=Board not moved::#486 is not moved to "Pronta": not accessible$/m)
    }),
  )

  it.effect('no token for the board: a notice and nothing else', () =>
    Effect.gen(function* () {
      const a = yield* merged([issue(486)], { reachable: false })
      assert.deepStrictEqual([a.report, a.asked], [null, []])
      assert.match(a.said, /^::notice .*no token with the Projects permission/)
    }),
  )

  it.effect('a project with no board or no blocked-by relation has no check', () =>
    Effect.gen(function* () {
      for (const rules of [null, { ...RULES, blockedBy: false }]) {
        const a = yield* merged([issue(486)], { rules })
        assert.deepStrictEqual([a.report, a.said, a.moved], [null, '', []])
      }
    }),
  )

  it.effect('a rerun does not write the comment twice', () =>
    Effect.gen(function* () {
      const comments = [`${readyMarker('candidate/4')}\nbefore`]
      const a = yield* merged([issue(486, undefined, 'Pronta')], { comments })
      assert.deepStrictEqual(a.told, [])
    }),
  )

  it.effect('an issue that cannot be read does not stop the others, and fails the run after the comment', () =>
    Effect.gen(function* () {
      const a = yield* merged([issue(2)], { blocked: [1, 2] })
      assert.deepStrictEqual(a.moved, ['I2'])
      assert.strictEqual(a.told.length, 1)
      assert.strictEqual(a.failure, 'issues the Ready check could not read or move: #1: #1 cannot be read')
    }),
  )
})
