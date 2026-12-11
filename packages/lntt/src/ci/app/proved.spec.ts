import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { ProvedRunsMemory, type ProvedRunsStart } from '../adapters/candidate-memory.ts'
import type { ProvedInput, ProvingPullRequest } from '../domain/proved.ts'
import { provedTree } from './proved.ts'

const R = 'acme/app'
const SHA = 'a'.repeat(40)
const HEAD = 'b'.repeat(40)
const BEFORE = 'c'.repeat(40)
const TREE = 'f'.repeat(40)

const input: ProvedInput = {
  repo: R,
  sha: SHA,
  before: BEFORE,
  branch: 'main',
  workflow: 'ci.yml',
  jobs: ['ci'],
  step: 'Full CI',
}

// A push that rebase-merged a pull request up to date with main, whose full CI is green on its head;
// each test breaks one answer.
const green = () =>
  ({
    trees: { [SHA]: TREE, [HEAD]: TREE },
    pullRequests: {
      [SHA]: [{ number: 7, merged_at: '2026-10-27T10:00:00Z', base: { ref: 'main' }, head: { sha: HEAD } }],
    },
    compared: { [`${BEFORE}...${HEAD}`]: 'ahead' },
    runs: {
      [HEAD]: [
        { id: 11, event: 'pull_request', status: 'completed', conclusion: 'success', html_url: 'https://run/11' },
      ],
    },
    jobs: {
      11: [
        {
          name: 'ci',
          conclusion: 'success',
          steps: [
            { name: 'Run pnpm test', conclusion: 'success' },
            { name: 'Full CI', conclusion: 'success' },
          ],
        },
      ],
    },
  }) satisfies ProvedRunsStart

const check = (answers: ProvedRunsStart, over: Partial<ProvedInput> = {}) =>
  Effect.runSync(provedTree({ ...input, ...over }).pipe(Effect.provide(ProvedRunsMemory(answers).layer)))

// The reason of a refusal; a tree proved reads `(proved)`, which no refusal matches.
function refusal(answers: ProvedRunsStart, over: Partial<ProvedInput> = {}): string {
  const result = check(answers, over)
  return result.proved ? '(proved)' : result.reason
}

describe('lntt ci proved', () => {
  it('proved: same tree, the base an ancestor of the head, the full CI green on the head', () => {
    const result = check(green())
    assert.strictEqual(result.proved, true)
    assert.match(result.reason, /#7/)
    assert.match(result.reason, /https:\/\/run\/11/)
  })

  it('a base identical to the head proves too', () => {
    const a: ProvedRunsStart = green()
    a.compared = { [`${BEFORE}...${HEAD}`]: 'identical' }
    assert.strictEqual(check(a).proved, true)
  })

  it('a different tree is not proved', () => {
    const a: ProvedRunsStart = green()
    a.trees = { [SHA]: TREE, [HEAD]: 'd'.repeat(40) }
    assert.match(refusal(a), /tree/)
  })

  it('a push no pull request explains is not proved', () => {
    const a: ProvedRunsStart = green()
    a.pullRequests = { [SHA]: [] }
    assert.match(refusal(a), /no merged pull request/)
  })

  it('a pull request merged into another branch, or not merged, does not count', () => {
    const a: ProvedRunsStart = green()
    a.pullRequests = {
      [SHA]: [
        { number: 7, merged_at: '2026-10-27T10:00:00Z', base: { ref: 'candidate/9' }, head: { sha: HEAD } },
        { number: 8, merged_at: null, base: { ref: 'main' }, head: { sha: HEAD } },
      ],
    }
    assert.match(refusal(a), /no merged pull request/)
  })

  it('two merged pull requests are ambiguous', () => {
    const a: ProvedRunsStart = green()
    const pr = { merged_at: '2026-10-27T10:00:00Z', base: { ref: 'main' }, head: { sha: HEAD } }
    a.pullRequests = {
      [SHA]: [
        { number: 7, ...pr },
        { number: 8, ...pr },
      ],
    }
    assert.match(refusal(a), /#7, #8/)
  })

  it('a head that does not contain the previous tip of the branch is not proved', () => {
    for (const status of ['behind', 'diverged']) {
      const a: ProvedRunsStart = green()
      a.compared = { [`${BEFORE}...${HEAD}`]: status }
      assert.match(refusal(a), /ancestor/)
    }
  })

  it('a push with no previous tip (a new branch) is not proved', () => {
    assert.match(refusal(green(), { before: '0'.repeat(40) }), /previous tip/)
    assert.match(refusal(green(), { before: '' }), /previous tip/)
  })

  it('no run of the workflow on the head is not proved', () => {
    const a: ProvedRunsStart = green()
    a.runs = { [HEAD]: [] }
    assert.match(refusal(a), /no pull request run/)
  })

  it('a push run, or one still in progress, proves nothing', () => {
    for (const run of [
      { id: 11, event: 'push', status: 'completed', conclusion: 'success' },
      { id: 11, event: 'pull_request', status: 'in_progress', conclusion: null },
    ]) {
      const a: ProvedRunsStart = green()
      a.runs = { [HEAD]: [run] }
      assert.match(refusal(a), /no pull request run/)
    }
  })

  it('a job that failed, was skipped or is missing proves nothing', () => {
    for (const jobs of [
      [{ name: 'ci', conclusion: 'failure', steps: [{ name: 'Full CI', conclusion: 'skipped' }] }],
      [{ name: 'ci', conclusion: 'skipped', steps: [] }],
      [{ name: 'lint', conclusion: 'success', steps: [{ name: 'Full CI', conclusion: 'success' }] }],
    ]) {
      const a: ProvedRunsStart = green()
      a.jobs = { 11: jobs }
      assert.match(refusal(a), /no pull request run/)
    }
  })

  it('a green run at the minimal level (the marker step skipped) proves nothing', () => {
    const a: ProvedRunsStart = green()
    a.jobs = { 11: [{ name: 'ci', conclusion: 'success', steps: [{ name: 'Full CI', conclusion: 'skipped' }] }] }
    assert.match(refusal(a), /no pull request run/)
  })

  it('without a marker step, the green jobs prove the tree', () => {
    const a: ProvedRunsStart = green()
    a.jobs = { 11: [{ name: 'ci', conclusion: 'success', steps: [] }] }
    assert.strictEqual(check(a, { step: undefined }).proved, true)
  })

  it('every named job must be green in the same run', () => {
    const a: ProvedRunsStart = green()
    a.jobs = {
      11: [
        { name: 'ci', conclusion: 'success', steps: [] },
        { name: 'e2e', conclusion: 'cancelled', steps: [] },
      ],
    }
    assert.match(refusal(a, { jobs: ['ci', 'e2e'], step: undefined }), /no pull request run/)
  })

  it('a red run beside a green one: the green one proves', () => {
    const a: ProvedRunsStart = green()
    a.runs = {
      [HEAD]: [
        { id: 10, event: 'pull_request', status: 'completed', conclusion: 'failure' },
        {
          id: 11,
          event: 'pull_request_review',
          status: 'completed',
          conclusion: 'success',
          html_url: 'https://run/11',
        },
      ],
    }
    a.jobs = { ...a.jobs, 10: [{ name: 'ci', conclusion: 'failure', steps: [] }] }
    assert.strictEqual(check(a).proved, true)
  })

  it('an answer that did not come is not proved, with its reason', () => {
    const a: ProvedRunsStart = green()
    a.compared = {}
    assert.strictEqual(refusal(a), `compare ${BEFORE}...${HEAD}: no answer`)
    assert.strictEqual(refusal({}), `pull requests of ${SHA}: no answer`)
  })

  it('a commit whose tree is no commit id is not proved', () => {
    const a: ProvedRunsStart = green()
    a.trees = { [SHA]: null, [HEAD]: null }
    assert.strictEqual(refusal(a), `no tree for ${SHA}`)
  })

  it('an element of another shape in a list is not proved either, with the reason', () => {
    const a: ProvedRunsStart = green()
    a.pullRequests = { [SHA]: [null] }
    assert.match(refusal(a), /^no merged pull request into main explains/)
    // A merged pull request with no head.
    const headless: ProvedRunsStart = green()
    headless.pullRequests = {
      [SHA]: [{ number: 7, merged_at: '2026-11-13T00:00:00Z', base: { ref: 'main' } } as ProvingPullRequest],
    }
    assert.match(refusal(headless), /^#7 has no head commit$/)
    const b: ProvedRunsStart = green()
    b.runs = { [HEAD]: [null] }
    const result = check(b)
    assert.strictEqual(result.proved, false)
    assert.match(result.reason, /^no pull request run of ci\.yml/)
  })

  it('a malformed input is not proved', () => {
    assert.match(refusal(green(), { sha: 'HEAD' }), /sha/)
    assert.match(refusal(green(), { jobs: [] }), /job/)
  })
})
