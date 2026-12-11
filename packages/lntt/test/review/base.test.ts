import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { type Clone, clone } from '../clone.ts'
import { bin, CONFIG, FAKE_CLAUDE, lntt, moveTo, repo } from './harness.ts'

describe('the base a round reads from', () => {
  let tmp: string
  let c: Clone

  const withCandidate = (config: Record<string, unknown>) =>
    JSON.stringify({ ...JSON.parse(CONFIG), delivery: { ...JSON.parse(CONFIG).delivery, ...config } })

  // A gh that answers the open-candidate query.
  function gh(): void {
    writeFileSync(
      join(bin, 'gh'),
      `#!/bin/sh\ncase "$*" in *"pr list"*) echo '[{"number":40,"headRefName":"candidate/13","body":""}]';; esac\n`,
    )
    chmodSync(join(bin, 'gh'), 0o755)
  }

  // The first commit the plan's range starts from.
  const from = (err: string) => /round 1, first round: (\w+)\.\./.exec(err)?.[1]
  const short = (sha: string) => c.git('rev-parse', '--short', sha)

  function branch(config: string, from: string): void {
    c = clone(tmp, { '.agents/config.jsonc': config })
    moveTo({ repo: c.repo })
    c.git('switch', '-qc', 'feat/5/x', from)
    c.git('commit', '-q', '--allow-empty', '-m', 'mine')
  }

  beforeEach(() => {
    rmSync(repo, { recursive: true, force: true })
    tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lntt-review-base-')))
    moveTo({ bin: join(tmp, 'bin'), log: join(tmp, 'log') })
    mkdirSync(bin)
    writeFileSync(join(bin, 'claude'), FAKE_CLAUDE)
    chmodSync(join(bin, 'claude'), 0o755)
  })

  afterEach(() => rmSync(tmp, { recursive: true, force: true }))

  test('with no candidate: origin/main, not the stale local main', () => {
    branch(CONFIG, 'origin/main')
    const r = lntt(['--plan'])
    assert.equal(r.code, 0, r.err)
    assert.equal(from(r.err), short(c.main))
  })

  test('a branch on the open candidate: from where it left the candidate', () => {
    branch(withCandidate({ candidate: { prefix: 'candidate/' } }), 'origin/candidate/13')
    gh()
    const r = lntt(['--plan'], { GITHUB_REPOSITORY: 'o/r' })
    assert.equal(r.code, 0, r.err)
    assert.equal(from(r.err), short(c.candidate))
  })

  test('an explicit --base wins over the open candidate', () => {
    branch(withCandidate({ candidate: { prefix: 'candidate/' } }), 'origin/candidate/13')
    gh()
    const r = lntt(['--plan', '--base', 'main'], { GITHUB_REPOSITORY: 'o/r' })
    assert.equal(r.code, 0, r.err)
    assert.equal(from(r.err), short(c.main))
  })

  test('GitHub unreachable (no gh): origin/main, and it says so', () => {
    branch(withCandidate({ candidate: { prefix: 'candidate/' } }), 'origin/candidate/13')
    const r = lntt(['--plan'], { GITHUB_REPOSITORY: 'o/r' })
    assert.equal(r.code, 0, r.err)
    assert.equal(from(r.err), short(c.main))
    assert.match(r.err, /the open candidate is unknown/)
  })
})
