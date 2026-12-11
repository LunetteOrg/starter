import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { git, ledgerFile, lntt, log, reading, repo } from './harness.ts'

describe('lntt review, with the findings the branch already closed', () => {
  const ledger = () => JSON.parse(readFileSync(ledgerFile(), 'utf8'))
  const verifies = () => readFileSync(log, 'utf8').match(/^VERIFY /gm)?.length ?? 0

  test('a refuted finding is kept with its proof; repeated on the unchanged line, it is dropped and asks no verifier', () => {
    const prompts = join(repo, '.git/prompts')
    const env = { FAKE_REVIEW: '- [warning] a.ts:1 — a may be 2 — check it', FAKE_PROMPTS: prompts }
    const first = lntt(['--base', 'main'], { ...env, FAKE_VERIFY: 'refuted\\na.ts:1 is the point' })
    assert.equal(first.code, 0, first.err)
    assert.deepEqual(
      ledger().closed.map((c: { id: string; outcome: string; cited: string; proof: string }) => [
        c.id,
        c.outcome,
        c.cited,
        c.proof,
      ]),
      [['f1', 'refuted', 'export const a = 2', 'claude opus: a.ts:1 is the point']],
    )
    assert.equal(ledger().branch, 'feat/1/x')

    // Line 1 stays as it was; the change adds line 2.
    writeFileSync(join(repo, 'a.ts'), 'export const a = 2\nexport const b = 1\n')
    git('commit', '-qam', 'b')
    const second = lntt(['--base', 'main'], { ...env, FAKE_VERIFY: 'confirmed\\nyes' })
    assert.equal(second.code, 0, second.err)
    assert.deepEqual(
      reading().repeated.map((f: { id: string; closedBy: string }) => [f.id, f.closedBy]),
      [['f2', 'f1']],
    )
    assert.match(second.err, /round 2 done in \d+s: 0 findings, 0 refuted, 0 failed, 0 partial, 0 skipped, 1 closed/)
    assert.equal(verifies(), 1, 'only the first round asked a verifier')
    assert.match(
      readFileSync(prompts, 'utf8'),
      /## Findings this branch already closed[\s\S]*- f1 \(warning\) `a\.ts:1`/,
    )
  })
})
