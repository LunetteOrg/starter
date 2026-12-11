import { assert, describe, it } from '@effect/vitest'
import { bodyLines, endings, isBlocking, openFindings, replyTo, roundClean } from './endings.ts'
import type { FoundFinding } from './finding.ts'
import type { ClosedFinding } from './ledger.ts'
import type { RoundResult } from './round.ts'
import type { CheckedFinding } from './verdict.ts'

const found = (id: string, over: Partial<CheckedFinding> = {}): CheckedFinding => ({
  id,
  severity: 'note',
  path: 'a.ts',
  line: 3,
  what: 'what',
  action: 'act',
  foundBy: [{ lens: 'code', agent: 'claude sonnet', session: 's' }],
  verdict: 'unverified',
  proofs: [],
  head: 'h1',
  ...over,
})
const entry = (id: string, outcome: ClosedFinding['outcome'], over: Partial<ClosedFinding> = {}): ClosedFinding => ({
  id,
  round: 1,
  severity: 'warning',
  path: 'c.md',
  line: 2,
  what: 'stale',
  cited: 'x',
  outcome,
  ...over,
})
const result = (over: Partial<RoundResult> = {}) =>
  ({
    round: 1,
    head: 'h1',
    findings: [],
    preexisting: [],
    failed: [],
    partial: [],
    blocking: ['blocker', 'warning'],
    ...over,
  }) as unknown as RoundResult

describe('what is open', () => {
  it('is every finding no ledger entry ended, whatever its severity, and the pre-existing ones', () => {
    const closed = [
      entry('f2', 'dropped', { reason: 'r' }),
      entry('f3', 'pre-existing'),
      entry('f4', 'followed-up', { issue: 12 }),
      entry('f5', 'fixed', { preexisting: true, commit: 'h2' }),
    ]
    const of = result({ findings: [found('f1'), found('f2'), found('f6', { verdict: 'withdrawn' })] })
    assert.deepStrictEqual(
      openFindings(of, closed).map((f) => [f.id, f.preexisting ?? false]),
      [
        ['f1', false],
        ['f3', true],
      ],
    )
  })

  it('holds the entries an older ledger accepted open, once each', () => {
    const closed = [entry('f1', 'accepted', { reason: 'a note' }), entry('f2', 'accepted', { reason: 'a note' })]
    assert.deepStrictEqual(
      openFindings(result({ findings: [found('f1')] }), closed).map((f) => f.id),
      ['f1', 'f2'],
    )
  })

  it('holds the pre-existing findings of a round that failed, which the ledger does not have yet', () => {
    const f9 = { ...found('f9'), preexisting: true } as FoundFinding
    assert.deepStrictEqual(
      openFindings(result({ preexisting: [f9] }), []).map((f) => [f.id, f.preexisting]),
      [['f9', true]],
    )
  })
})

describe('a clean round', () => {
  it('has nothing open, at any severity, and no reviewer that failed or was read in part', () => {
    assert.strictEqual(roundClean(result()), true)
    assert.strictEqual(roundClean(result({ findings: [found('f1')] })), false, 'a note')
    assert.strictEqual(roundClean(result({ findings: [found('f1')] }), [entry('f1', 'dropped', { reason: 'r' })]), true)
    assert.strictEqual(roundClean(result(), [entry('f1', 'pre-existing')]), false, 'a pre-existing finding')
    const failure = { lens: 'code', agent: 'a', error: 'e' }
    assert.strictEqual(roundClean(result({ failed: [failure] })), false)
    assert.strictEqual(roundClean(result({ partial: [{ lens: 'code', agent: 'a', lines: [], reply: '' }] })), false)
  })
})

describe('who can end a finding', () => {
  const blocking = ['blocker', 'warning'] as const
  const warning = found('f1', { severity: 'warning', verdict: 'confirmed' })
  const note = found('f2')
  const open = (f: CheckedFinding, closed: ClosedFinding[] = []) => {
    const [first] = openFindings(result({ findings: [f] }), closed)
    assert.ok(first)
    return first
  }

  it('a blocking severity blocks; a note, a warning past warningRounds and a pre-existing finding do not', () => {
    assert.strictEqual(isBlocking(open(warning), [...blocking]), true)
    assert.strictEqual(isBlocking(open(warning), ['blocker']), false)
    assert.strictEqual(isBlocking(open(note), [...blocking]), false)
    const [preexisting] = openFindings(result(), [entry('f3', 'pre-existing', { severity: 'blocker' })])
    assert.ok(preexisting)
    assert.strictEqual(isBlocking(preexisting, [...blocking]), false)
  })

  it('an answer to a blocking finding goes to its reviewers; to any other it is the reason it is dropped', () => {
    const answer = { kind: 'answer', text: 'the\n  reason ' } as const
    assert.deepStrictEqual(replyTo(open(warning), answer, [...blocking], 'h2'), { ask: 'the\n  reason ' })
    assert.deepStrictEqual(replyTo(open(note), answer, [...blocking], 'h2'), {
      end: { outcome: 'dropped', reason: 'the reason' },
    })
  })

  it('fixed is the next round’s to say of a blocking finding, and the author’s of any other, once committed', () => {
    assert.deepStrictEqual(replyTo(open(warning), { kind: 'fixed' }, [...blocking], 'h2'), {
      refused: 'f1 is a blocking warning: the next round says whether it is fixed',
    })
    assert.deepStrictEqual(replyTo(open(note), { kind: 'fixed' }, [...blocking], 'h1'), {
      refused: 'f2: no commit since the round that found it',
    })
    assert.deepStrictEqual(replyTo(open(note), { kind: 'fixed' }, [...blocking], 'h2'), {
      end: { outcome: 'fixed', commit: 'h2' },
    })
  })

  it('a finding of a state or a ledger with no head kept is taken as fixed on the author’s word', () => {
    const [old] = openFindings(result(), [entry('f3', 'pre-existing')])
    assert.ok(old)
    assert.deepStrictEqual(replyTo(old, { kind: 'fixed' }, [...blocking], 'h2'), {
      end: { outcome: 'fixed', commit: 'h2' },
    })
  })

  it('an issue or a decision ends any finding, a blocking one as decided by a person', () => {
    const issue = { kind: 'issue', issue: 12 } as const
    assert.deepStrictEqual(replyTo(open(note), issue, [...blocking], 'h1'), {
      end: { outcome: 'followed-up', issue: 12 },
    })
    assert.deepStrictEqual(replyTo(open(warning), issue, [...blocking], 'h1'), {
      end: { outcome: 'followed-up', issue: 12, decided: true },
    })
    assert.deepStrictEqual(replyTo(open(warning), { kind: 'decided', reason: 'out of scope' }, [...blocking], 'h1'), {
      end: { outcome: 'dropped', reason: 'out of scope', decided: true },
    })
  })
})

describe('the findings a pull request body lists', () => {
  it('each dropped, followed up or pre-existing, with its severity and how it ended; one still open says so', () => {
    const closed = [
      entry('f10', 'dropped', { severity: 'blocker', reason: 'r', decided: true }),
      entry('f2', 'followed-up', { issue: 12 }),
      entry('f3', 'fixed', { preexisting: true, commit: 'h2' }),
      entry('f4', 'fixed', { commit: 'h2' }),
      entry('f5', 'refuted', { proof: 'claude: no' }),
      entry('f6', 'refuted', { proof: 'withdrawn', reason: 'line 1 is the point', path: null, line: null }),
      entry('f7', 'pre-existing'),
    ]
    assert.deepStrictEqual(bodyLines(result({ findings: [found('f8')] }), closed), [
      '- f2 [warning] `c.md:2` — stale — followed up: #12',
      '- f3 [warning] [pre-existing] `c.md:2` — stale — fixed: h2',
      '- f6 [warning] (no anchor) — stale — dropped: line 1 is the point (withdrawn by its reviewers)',
      '- f7 [warning] [pre-existing] `c.md:2` — stale — open',
      '- f8 [note] `a.ts:3` — what — open',
      '- f10 [blocker] `c.md:2` — stale — dropped: r (decided by a person)',
    ])
  })
})

describe('an entry of the ledger', () => {
  it('replaces the one the finding had, and keeps that it was pre-existing', () => {
    const before = [entry('f1', 'pre-existing'), entry('f2', 'refuted', { proof: 'p' })]
    const [open] = openFindings(result(), before)
    assert.ok(open)
    const after = endings(before, open, 3, { outcome: 'dropped', reason: 'r' })
    assert.deepStrictEqual(
      after.map((c) => [c.id, c.outcome, c.preexisting ?? false, c.round, c.reason]),
      [
        ['f2', 'refuted', false, 1, undefined],
        ['f1', 'dropped', true, 3, 'r'],
      ],
    )
    assert.deepStrictEqual(openFindings(result(), after), [])
  })
})
