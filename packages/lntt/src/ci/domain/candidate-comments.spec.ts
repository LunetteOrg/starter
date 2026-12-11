import { assert, describe, it } from '@effect/vitest'
import { announceComment, isAnnounced } from './candidate-comments.ts'
import type { CandidateConfig } from './candidate-config.ts'

const config: CandidateConfig = {
  base: 'main',
  prefix: 'candidate/',
  hotfix: { prefix: 'hotfix/', label: 'hotfix' },
  status: { inRelease: 'In release', done: 'Done' },
  retrospective: '## 🔁 Retro\n<!-- retro:start -->\n- **Friction:**\n<!-- retro:end -->\n',
  automated: [{ author: 'dependabot[bot]', branch: 'dependabot/', runs: 'after-approval', ci: 'full' }],
}
describe('announceComment', () => {
  it('the announcement names the candidate and is recognised per candidate', () => {
    const comment = announceComment(config, { candidateBranch: 'candidate/4', candidatePr: 40 })
    assert.match(comment, /candidate 4 \(#40\) will close this issue/)
    assert.strictEqual(isAnnounced(['ok', comment], 'candidate/4'), true)
    assert.strictEqual(isAnnounced([comment], 'candidate/14'), false)
    assert.strictEqual(isAnnounced([comment], 'candidate/41'), false)
    assert.strictEqual(isAnnounced([null], 'candidate/4'), false)
  })
})
