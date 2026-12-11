import { assert, describe, it } from '@effect/vitest'
import type { FoundFinding } from './finding.ts'
import { parseOutcome, parseWithdrawal, verdict, verifiersFor } from './verdict.ts'

describe('the adversarial check', () => {
  const sonnet = { kind: 'claude', model: 'sonnet' }
  const mistral = { kind: 'opencode', model: 'mistral/devstral' }
  const glm = { kind: 'opencode', model: 'opencode/glm', optional: true }
  const found = (...by: string[]): FoundFinding => ({
    id: 'f1',
    severity: 'blocker',
    path: 'a.ts',
    line: 1,
    what: 'w',
    action: 'a',
    foundBy: by.map((agent) => ({ lens: 'code', agent, session: 's' })),
  })

  it('every verifier but the agents that found it; the same agent only when no other is listed', () => {
    assert.deepStrictEqual(verifiersFor(found('claude sonnet'), [sonnet, mistral]), [mistral])
    assert.deepStrictEqual(verifiersFor(found('opencode x/y'), [sonnet, mistral]), [sonnet, mistral])
    assert.deepStrictEqual(verifiersFor(found('claude sonnet'), [sonnet]), [sonnet])
  })

  it('a finding always has a required verifier: the finder itself when the others are optional', () => {
    assert.deepStrictEqual(verifiersFor(found('claude sonnet'), [sonnet, glm]), [glm, sonnet])
    assert.deepStrictEqual(verifiersFor(found('opencode opencode/deepseek'), [sonnet, glm]), [sonnet, glm])
  })

  it('a verifier answers confirmed, refuted or undecided on its first line, then the proof', () => {
    assert.deepStrictEqual(parseOutcome('confirmed\nsrc/a.ts:3 reads the base first'), {
      outcome: 'confirmed',
      proof: 'src/a.ts:3 reads the base first',
    })
    assert.deepStrictEqual(parseOutcome('**Refuted.**\nline 9 guards it'), {
      outcome: 'refuted',
      proof: 'line 9 guards it',
    })
    assert.deepStrictEqual(parseOutcome('I think it is fine'), { outcome: 'undecided', proof: 'I think it is fine' })
  })

  it('the verdict word on a line of its own or followed by the proof on the same line', () => {
    assert.deepStrictEqual(parseOutcome('refuted: a.ts:2 guards it'), { outcome: 'refuted', proof: 'a.ts:2 guards it' })
    assert.deepStrictEqual(parseOutcome('Confirmed — line 9 drops the id\nmore'), {
      outcome: 'confirmed',
      proof: 'line 9 drops the id\nmore',
    })
    assert.deepStrictEqual(parseWithdrawal('withdrawn — line 120 excludes it'), {
      withdrawn: true,
      reason: 'line 120 excludes it',
    })
    assert.strictEqual(parseOutcome('confirmedly not').outcome, 'undecided')
  })

  it('all confirm: confirmed; all refute: refuted; split, failed or none: undecided', () => {
    assert.strictEqual(verdict(['confirmed', 'confirmed']), 'confirmed')
    assert.strictEqual(verdict(['refuted', 'refuted']), 'refuted')
    assert.strictEqual(verdict(['confirmed', 'refuted']), 'undecided')
    assert.strictEqual(verdict(['confirmed', 'undecided']), 'undecided')
    assert.strictEqual(verdict([]), 'undecided')
  })

  it('a reviewer answering the author: withdrawn or kept on the first line', () => {
    assert.deepStrictEqual(parseWithdrawal('Withdrawn\nline 120 excludes it'), {
      withdrawn: true,
      reason: 'line 120 excludes it',
    })
    assert.deepStrictEqual(parseWithdrawal('kept\nthe guard is after the call'), {
      withdrawn: false,
      reason: 'the guard is after the call',
    })
  })
})
