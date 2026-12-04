import { assert, describe, it } from '@effect/vitest'
import { AGENT_FILES } from '../../testing/templates.ts'
import { type BriefValues, renderBrief as fillBrief } from './brief.ts'

// The brief of a plain issue, from `template` or the shipped agents/brief.md.
const renderBrief = (template: string | undefined, values: BriefValues) => fillBrief(AGENT_FILES, template, values)

describe('the brief', () => {
  it('fills the issue, title, branch and worktree into the template', () => {
    const brief = renderBrief('#{{issue}} {{title}} on {{branch}} in {{worktree}}', {
      issue: 78,
      title: 'Start an agent',
      branch: 'feat/78/start-agent',
      worktree: '/w',
    })
    assert.strictEqual(brief, '#78 Start an agent on feat/78/start-agent in /w')
  })

  it('the shipped template names the stop point and the friction return', () => {
    const brief = renderBrief(undefined, { issue: 78, title: 'T', branch: 'feat/78/t', worktree: '/w' })
    assert.match(brief, /#78/)
    assert.match(brief, /draft/)
    assert.match(brief, /no merge/i)
    assert.match(brief, /gh pr ready/)
    assert.match(brief, /friction/i)
    assert.match(brief, /\/w/)
    assert.notMatch(brief, /\{\{/)
  })

  it('the shipped template routes every wait to the orchestrator, with the issue', () => {
    const brief = renderBrief(undefined, { issue: 78, title: 'T', branch: 'feat/78/t', worktree: '/w' })
    assert.match(brief, /## Every wait goes through the mailbox/)
    assert.match(brief, /`pnpm exec lntt ask --to orchestrator --issue 78 "<…>"`/)
    assert.match(brief, /1Password/)
    assert.match(brief, /`pnpm exec lntt ask --wait <id>`/)
    assert.match(brief, /re-read your mailbox:\n`pnpm exec lntt inbox --as child --issue 78`/)
  })
})
