import { assert, describe, it } from '@effect/vitest'
import { TEMPLATES } from '../../testing/templates.ts'
import type { FoundFinding } from '../domain/finding.ts'
import type { PromptValues } from './fill.ts'
import { renderReviewPrompt as renderReview } from './review.ts'
import { renderVerifyPrompt as renderVerify } from './verify.ts'

// The prompts filled from lntt's own texts (agents/).
const renderReviewPrompt = (lens: string, values: Omit<PromptValues, 'templates'>, brief?: string) =>
  renderReview(lens, { templates: TEMPLATES, ...values }, brief)
const renderVerifyPrompt = (found: FoundFinding, values: Omit<PromptValues, 'templates'>) =>
  renderVerify(found, { templates: TEMPLATES, ...values })

describe('the prompt', () => {
  it('the lens brief with the range, the files and the diff filled in', () => {
    const prompt = renderReviewPrompt('code', {
      base: 'mb',
      head: 'h2',
      files: ['a.ts', 'b.ts'],
      diff: 'DIFF',
      records: 'RECORDS',
    })
    assert.match(prompt, /mb\.\.h2/)
    assert.match(prompt, /a\.ts\nb\.ts|- a\.ts\n- b\.ts/)
    assert.match(prompt, /DIFF/)
    assert.match(prompt, /\[blocker\|warning\|note\]/)
    assert.match(prompt, /read-only|only read/i)
    assert.notMatch(prompt, /\{\{/)
  })

  it('a lens with no brief of its own and none shipped is an error, not an empty prompt', () => {
    assert.throws(
      () => renderReviewPrompt('security', { base: 'mb', head: 'h', files: [], diff: '', records: '' }),
      /the lens security has no brief: give it one in delivery\.review/,
    )
  })

  it('the decisions lens gets the records to check against', () => {
    const prompt = renderReviewPrompt('decisions', { base: 'mb', head: 'h', files: [], diff: '', records: 'RECORDS' })
    assert.match(prompt, /RECORDS/)
  })

  it('a lens with an area of lntt check gets its results; another lens nothing of them', () => {
    const values = {
      base: 'mb',
      head: 'h',
      files: [],
      diff: '',
      records: 'R',
      checks: { decisions: '{"status":"FAIL"}' },
    }
    const decisions = renderReviewPrompt('decisions', values)
    assert.match(decisions, /lntt check decisions --base mb --json/)
    assert.match(decisions, /\{"status":"FAIL"\}/)
    assert.notMatch(renderReviewPrompt('code', values), /lntt check|"status"/)
    assert.notMatch(renderReviewPrompt('code', values), /\{\{/)
  })
})

describe("the project's phase", () => {
  // Before production some findings are noise: the reviewer and the verifier read one
  // list of what is not a finding yet and of what holds anyway
  // (agents/review/before-production.md).
  const values = (phase?: 'development' | 'production') => ({
    base: 'mb',
    head: 'h',
    files: ['a.ts'],
    diff: 'DIFF',
    records: 'R',
    ...(phase === undefined ? {} : { phase }),
  })
  const found: FoundFinding = {
    id: 'f1',
    severity: 'warning',
    path: 'a.ts',
    line: 1,
    what: 'w',
    action: 'a',
    foundBy: [],
  }
  const relaxed =
    /## Before production[\s\S]*Not a finding yet[\s\S]*Migrations[\s\S]*Redirects[\s\S]*Backward compatibility[\s\S]*rewrite[\s\S]*Findings anyway[\s\S]*Security[\s\S]*Tests[\s\S]*decision records[\s\S]*asks for one of the items above[\s\S]*still holds: a change against it is a\s+finding/

  it('in development every lens and the verifier read what is not a finding yet and what holds anyway', () => {
    for (const lens of ['decisions', 'code', 'tests']) {
      const prompt = renderReviewPrompt(lens, values('development'))
      assert.match(prompt, relaxed, lens)
      assert.notMatch(prompt, /\{\{/, lens)
    }
    assert.match(renderReviewPrompt('code', values('development'), 'A brief of the project.'), relaxed)
    assert.match(renderVerifyPrompt(found, values('development')), relaxed)
    // The section ends before what follows it, a blank line apart.
    assert.match(renderReviewPrompt('code', values('development')), /phase\.\n\n## How to answer/)
    assert.match(renderVerifyPrompt(found, values('development')), /phase\.\n\nYou can only read/)
  })

  it('in production, or with no phase, nothing of it is in a prompt', () => {
    for (const phase of ['production', undefined] as const) {
      assert.notMatch(renderReviewPrompt('code', values(phase)), /Before production|\{\{/, String(phase))
      assert.notMatch(renderVerifyPrompt(found, values(phase)), /Before production|\{\{/, String(phase))
    }
  })
})
