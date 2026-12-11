import { assert, describe, it } from '@effect/vitest'
import {
  candidateName,
  carryOverDecision,
  closeDecision,
  guardDecision,
  isCandidateMerge,
  isHotfix,
  nextCandidateNumber,
  orphanCandidate,
  pickBoard,
  retargetDecision,
  sweepDecision,
} from './candidate.ts'
import type { CandidateConfig } from './candidate-config.ts'

const config: CandidateConfig = {
  base: 'main',
  prefix: 'candidate/',
  hotfix: { prefix: 'hotfix/', label: 'hotfix' },
  status: { inRelease: 'In release', done: 'Done' },
  retrospective: '## 🔁 Retro\n<!-- retro:start -->\n- **Friction:**\n<!-- retro:end -->\n',
  automated: [{ author: 'dependabot[bot]', branch: 'dependabot/', runs: 'after-approval', ci: 'full' }],
}
// pelion's shape: release/<N>, same base and hotfix markers.
const pelion: CandidateConfig = { ...config, prefix: 'release/' }

describe('names and numbers', () => {
  it('the name is the prefix without its separator', () => {
    assert.strictEqual(candidateName(config), 'candidate')
    assert.strictEqual(candidateName(pelion), 'release')
    assert.strictEqual(candidateName({ ...config, prefix: 'rc-' }), 'rc')
  })

  it('the next number is one more than the highest candidate, branch or pull request', () => {
    assert.strictEqual(nextCandidateNumber(config, ['candidate/2', 'candidate/10', 'candidate/9']), 11)
    assert.strictEqual(nextCandidateNumber(config, []), 1)
    assert.strictEqual(
      nextCandidateNumber(config, ['candidate/x', 'candidate/3-fix', 'feat/candidate/7', 'candidate/4']),
      5,
    )
    assert.strictEqual(nextCandidateNumber(pelion, ['release/4', 'candidate/9']), 5)
  })

  it('an orphan branch, newer than every candidate pull request, is picked up', () => {
    assert.strictEqual(
      orphanCandidate(config, { branches: ['candidate/4', 'candidate/5'], prHeads: ['candidate/3', 'candidate/4'] }),
      'candidate/5',
    )
    assert.strictEqual(orphanCandidate(config, { branches: ['candidate/4'], prHeads: ['candidate/4'] }), null)
    assert.strictEqual(orphanCandidate(config, { branches: ['candidate/2'], prHeads: ['candidate/5'] }), null)
  })
})

describe('isHotfix and retargetDecision', () => {
  const pr = { baseRef: 'main', headRef: 'feat/31/x', labels: [] }

  it('a hotfix by branch prefix or by label, in any case', () => {
    assert.strictEqual(isHotfix(config, { headRef: 'hotfix/login-500' }), true)
    assert.strictEqual(isHotfix(config, { headRef: 'fix/12/login', labels: ['bug', 'Hotfix'] }), true)
    assert.strictEqual(isHotfix(config, { headRef: 'fix/12/hotfix-login', labels: ['bug'] }), false)
    assert.strictEqual(
      isHotfix({ ...config, hotfix: { prefix: 'urgent/', label: 'urgent' } }, { headRef: 'urgent/x' }),
      true,
    )
  })

  it('a pull request into the base moves; others, candidates and hotfixes stay', () => {
    assert.strictEqual(retargetDecision(config, pr).move, true)
    assert.strictEqual(retargetDecision(config, { ...pr, baseRef: 'candidate/3' }).move, false)
    assert.strictEqual(retargetDecision(config, { ...pr, headRef: 'candidate/3' }).move, false)
    assert.strictEqual(retargetDecision(config, { ...pr, headRef: 'hotfix/x' }).move, false)
    assert.strictEqual(retargetDecision(config, { ...pr, labels: ['hotfix'] }).move, false)
    assert.strictEqual(retargetDecision({ ...config, base: 'trunk' }, pr).move, false)
  })

  it("a bot's pull request (delivery.automated) stays; the same branch from someone else moves", () => {
    const bump = { ...pr, headRef: 'dependabot/npm/x' }
    assert.strictEqual(retargetDecision(config, { ...bump, author: 'dependabot[bot]' }).move, false)
    assert.strictEqual(retargetDecision(config, { ...bump, author: 'octocat' }).move, true)
  })
})

describe('guardDecision', () => {
  const pr = { number: 7, baseRef: 'main', headRef: 'feat/31/x', labels: [], author: 'octocat', fromFork: false }

  it('a pull request into another branch, the candidate, a hotfix, a Dependabot one pass', () => {
    assert.strictEqual(guardDecision(config, { ...pr, baseRef: 'candidate/3' }).pass, true)
    assert.strictEqual(guardDecision(config, { ...pr, headRef: 'candidate/3' }).pass, true)
    assert.strictEqual(guardDecision(pelion, { ...pr, headRef: 'release/3' }).pass, true)
    assert.strictEqual(guardDecision(config, { ...pr, headRef: 'hotfix/login' }).pass, true)
    assert.strictEqual(guardDecision(config, { ...pr, labels: ['Hotfix'] }).pass, true)
    const bump = { ...pr, headRef: 'dependabot/npm_and_yarn/vite-7.1.0' }
    assert.strictEqual(guardDecision(config, { ...bump, author: 'dependabot[bot]' }).pass, true)
    // gh names the same bot app/dependabot.
    assert.strictEqual(guardDecision(config, { ...bump, author: 'app/dependabot' }).pass, true)
  })

  it('any other pull request into the base fails, with the remedy', () => {
    const decision = guardDecision(config, pr)
    assert.strictEqual(decision.pass, false)
    assert.match(decision.reason, /#7 targets main and is neither the candidate nor a hotfix/)
    assert.match(decision.reason, /pnpm exec lntt ci candidate --pr 7/)
    assert.match(decision.reason, /`hotfix` label/)
    // A Dependabot branch from someone else, a person's branch named like Dependabot's.
    assert.strictEqual(guardDecision(config, { ...pr, headRef: 'dependabot/npm_and_yarn/x' }).pass, false)
    assert.strictEqual(guardDecision(config, { ...pr, author: 'dependabot[bot]' }).pass, false)
    assert.strictEqual(guardDecision(pelion, { ...pr, headRef: 'candidate/3' }).pass, false)
  })

  it('a branch name counts only from this repository; the hotfix label from anywhere', () => {
    const fork = { ...pr, fromFork: true }
    assert.strictEqual(guardDecision(config, { ...fork, headRef: 'candidate/3' }).pass, false)
    assert.strictEqual(guardDecision(config, { ...fork, headRef: 'hotfix/login' }).pass, false)
    assert.strictEqual(guardDecision(config, { ...fork, labels: ['hotfix'] }).pass, true)
    const bump = { ...pr, headRef: 'dependabot/npm_and_yarn/x', author: 'dependabot[bot]' }
    assert.strictEqual(guardDecision(config, { ...bump, fromFork: true }).pass, false)
    // An older gh names the bot dependabot.
    assert.strictEqual(guardDecision(config, { ...bump, author: 'dependabot' }).pass, true)
  })

  it('a head whose repository is unknown counts as a fork', () => {
    const unknown = { ...pr, fromFork: undefined }
    assert.strictEqual(guardDecision(config, { ...unknown, headRef: 'candidate/3' }).pass, false)
    assert.strictEqual(guardDecision(config, { ...unknown, labels: ['hotfix'] }).pass, true)
  })
})

describe('isCandidateMerge', () => {
  it('only the merged candidate into the base', () => {
    assert.strictEqual(isCandidateMerge(config, { merged: true, baseRef: 'main', headRef: 'candidate/4' }), true)
    assert.strictEqual(isCandidateMerge(config, { merged: true, baseRef: 'candidate/4', headRef: 'feat/x' }), false)
    assert.strictEqual(isCandidateMerge(config, { merged: false, baseRef: 'main', headRef: 'candidate/4' }), false)
    assert.strictEqual(isCandidateMerge(config, { merged: true, baseRef: 'main', headRef: 'feat/x' }), false)
  })
})

describe('carryOverDecision', () => {
  const open = (number: number, fields = {}) => ({
    number,
    baseRef: 'main',
    headRef: `feat/${number}/x`,
    author: 'someone',
    labels: [] as string[],
    lastBaseChange: null as { from: string; to: string } | null,
    ...fields,
  })

  it('pull requests still on the candidate, and those GitHub moved from it onto the base', () => {
    const decision = carryOverDecision(config, {
      candidateBranch: 'candidate/4',
      openPrs: [
        open(12, { baseRef: 'candidate/4' }),
        open(11, { lastBaseChange: { from: 'candidate/4', to: 'main' } }),
      ],
    })
    assert.deepStrictEqual(decision.move, [11, 12])
  })

  it('others, hotfixes, candidates and the bots of delivery.automated stay', () => {
    const fromCandidate = { lastBaseChange: { from: 'candidate/4', to: 'main' } }
    const decision = carryOverDecision(config, {
      candidateBranch: 'candidate/4',
      openPrs: [
        open(1),
        open(2, { lastBaseChange: { from: 'candidate/3', to: 'main' } }),
        open(3, { baseRef: 'candidate/5' }),
        open(4, { ...fromCandidate, labels: ['hotfix'] }),
        open(5, { ...fromCandidate, headRef: 'hotfix/y' }),
        open(6, { ...fromCandidate, headRef: 'candidate/5' }),
        open(7, { ...fromCandidate, headRef: 'dependabot/npm/x', author: 'dependabot[bot]' }),
      ],
    })
    assert.deepStrictEqual(decision.move, [])
  })
})

describe('sweepDecision', () => {
  const open = (number: number, fields = {}) => ({
    number,
    baseRef: 'main',
    headRef: `feat/${number}/x`,
    author: 'someone',
    labels: [] as string[],
    lastBaseChange: null as { from: string; to: string } | null,
    ...fields,
  })

  it('pull requests stranded on a candidate that is no longer open move; others stay', () => {
    const decision = sweepDecision(config, {
      openCandidates: ['candidate/5'],
      openPrs: [
        open(1, { baseRef: 'candidate/4' }),
        open(2, { lastBaseChange: { from: 'candidate/3', to: 'main' } }),
        open(3, { baseRef: 'candidate/5' }),
        open(4, { lastBaseChange: { from: 'candidate/5', to: 'main' } }),
        open(5, { baseRef: 'candidate/4', labels: ['hotfix'] }),
        open(6, { baseRef: 'candidate/4', headRef: 'dependabot/npm/x', author: 'dependabot[bot]' }),
        open(7, { baseRef: 'main', headRef: 'candidate/5' }),
        open(8),
      ],
    })
    assert.deepStrictEqual(decision.move, [1, 2])
  })
})

describe('closeDecision', () => {
  it('closeDecision: open issues close, closed ones and pull requests stay', () => {
    assert.deepStrictEqual(
      closeDecision([
        { number: 1, state: 'open', isPr: false },
        { number: 2, state: 'closed', isPr: false },
        { number: 3, state: 'open', isPr: true },
        { number: 4, state: 'OPEN', isPr: false },
      ]),
      { close: [1, 4], alreadyClosed: [2], notIssues: [3] },
    )
  })
})

describe('pickBoard', () => {
  const own = { name: 'own' }
  const withToken = (t: string) => ({ name: t })

  it('the Projects token wins, in a workflow or not', () => {
    assert.deepStrictEqual(pickBoard('tok', true, own, withToken), { name: 'tok' })
    assert.deepStrictEqual(pickBoard('tok', false, own, withToken), { name: 'tok' })
  })

  it('a workflow without the token has no board, a terminal uses its own login', () => {
    assert.strictEqual(pickBoard(undefined, true, own, withToken), undefined)
    assert.strictEqual(pickBoard(undefined, false, own, withToken), own)
    assert.strictEqual(pickBoard('', true, own, withToken), undefined)
  })
})
