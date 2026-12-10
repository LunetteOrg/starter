import { assert, describe, it } from '@effect/vitest'
import { candidateBody, recordMerges } from './candidate-body.ts'
import type { CandidateConfig } from './candidate-config.ts'

const config: CandidateConfig = {
  base: 'main',
  prefix: 'candidate/',
  hotfix: { prefix: 'hotfix/', label: 'hotfix' },
  status: { inRelease: 'In release', done: 'Done' },
  retrospective: '## 🔁 Retro\n<!-- retro:start -->\n- **Friction:**\n<!-- retro:end -->\n',
  automated: [{ author: 'dependabot[bot]', branch: 'dependabot/', runs: 'after-approval', ci: 'full' }],
}
describe('candidateBody', () => {
  it('a sentence naming the candidate, then the two empty lists', () => {
    const body = candidateBody(config, 3)
    assert.match(body, /^Candidate 3: pull requests into `main` land here/)
    assert.match(body, /<!-- candidate:prs:start -->\n<!-- candidate:prs:end -->/)
    assert.match(body, /<!-- candidate:closes:start -->\n<!-- candidate:closes:end -->/)
  })
})

describe('recordMerges', () => {
  it('adds the pull request line and its closing lines, once', () => {
    const pr = { number: 70, title: 'ci: cache', closes: ['#69', '#71'] }
    const body = recordMerges(candidateBody(config, 3), [pr])
    assert.match(body, /- #70 ci: cache\n/)
    assert.match(body, /Closes #69\nCloses #71\n/)
    assert.strictEqual(recordMerges(body, [pr]), body)
  })

  it('lists in the order given and does not repeat a shared issue', () => {
    const later = recordMerges(candidateBody(config, 3), [{ number: 123, title: 'b', closes: ['#6'] }])
    const both = recordMerges(later, [
      { number: 12, title: 'a', closes: ['#5'] },
      { number: 123, title: 'b', closes: ['#5', '#6'] },
    ])
    assert.match(both, /- #12 a\n- #123 b\n/)
    assert.match(both, /Closes #5\nCloses #6\n/)
    assert.strictEqual(both.match(/Closes #5/g)?.length, 1)
  })

  it('keeps lines written by hand after the rebuilt ones', () => {
    const body = candidateBody(config, 3)
      .replace('<!-- candidate:prs:end -->', '- by hand\n<!-- candidate:prs:end -->')
      .replace('<!-- candidate:closes:end -->', 'Closes #9\n<!-- candidate:closes:end -->')
    const next = recordMerges(body, [{ number: 7, title: 't', closes: ['#1'] }])
    assert.match(next, /- #7 t\n- by hand\n/)
    assert.match(next, /Closes #1\nCloses #9\n/)
  })

  it('a body without the markers gets both blocks at the end, its text kept', () => {
    const body = recordMerges('Written by hand.', [{ number: 7, title: 't', closes: ['#1'] }])
    assert.ok(body.startsWith('Written by hand.\n\n'))
    assert.match(body, /- #7 t/)
    assert.match(body, /Closes #1/)
  })
})
