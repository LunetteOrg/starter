import { assert, describe, it } from '@effect/vitest'
import type { CandidateConfig } from './candidate-config.ts'
import { followDecision } from './follow.ts'

const config: CandidateConfig = {
  base: 'main',
  prefix: 'candidate/',
  hotfix: { prefix: 'hotfix/', label: 'hotfix' },
  status: { inRelease: 'In release', done: 'Done' },
  retrospective: '## 🔁 Retro\n<!-- retro:start -->\n- **Friction:**\n<!-- retro:end -->\n',
  automated: [{ author: 'dependabot[bot]', branch: 'dependabot/', runs: 'after-approval', ci: 'full' }],
}
describe('followDecision', () => {
  it('no candidate open: nothing', () => {
    assert.deepStrictEqual(followDecision(config, { candidate: null, behindBy: 3, prsInto: [] }), {
      path: 'none',
      reason: 'no candidate open',
    })
  })

  it('the base is an ancestor of the candidate: nothing', () => {
    assert.deepStrictEqual(followDecision(config, { candidate: 'candidate/4', behindBy: 0, prsInto: [12] }), {
      path: 'none',
      reason: 'main is an ancestor of candidate/4',
    })
  })

  it('the base moved and nobody stands on the candidate: rebase', () => {
    assert.deepStrictEqual(followDecision(config, { candidate: 'candidate/4', behindBy: 2, prsInto: [] }), {
      path: 'rebase',
      reason: 'main moved and no pull request is open into candidate/4: rebase',
    })
  })

  it('the base moved and pull requests are open into the candidate: merge', () => {
    assert.deepStrictEqual(followDecision(config, { candidate: 'candidate/4', behindBy: 1, prsInto: [15, 12] }), {
      path: 'merge',
      reason: 'main moved and #12, #15 are open into candidate/4: merge main into it, no rewrite',
    })
    assert.strictEqual(
      followDecision(config, { candidate: 'candidate/4', behindBy: 1, prsInto: [12] }).reason,
      'main moved and #12 is open into candidate/4: merge main into it, no rewrite',
    )
  })

  it('the base name comes from the configuration', () => {
    const trunk = { ...config, base: 'trunk' }
    assert.strictEqual(
      followDecision(trunk, { candidate: 'candidate/4', behindBy: 1, prsInto: [] }).reason,
      'trunk moved and no pull request is open into candidate/4: rebase',
    )
  })
})
