import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { blocker, git, lntt, query, repo } from './harness.ts'

describe("a round's stdout", () => {
  // The lines of status past its folded block: what a round prints.
  const statusThings = () => `${lntt(['status']).out.split('\n').slice(9).join('\n')}`

  test('is the summary of status, a finding per line and no JSON', () => {
    const r = lntt(['--base', 'main'], blocker)
    assert.equal(r.code, 1, r.err)
    const head = git('rev-parse', '--short', 'HEAD')
    assert.equal(
      r.out,
      [
        `lntt review: feat/1/x: round 1 of 4, reviewed ${head}, not clean; 1 open (1 blocking), 0 replied, 0 closed, 3k tokens, $0.02`,
        '  f1 blocker confirmed a.ts:1 — wrong',
        '',
      ].join('\n'),
    )
    assert.equal(r.out, statusThings())
  })

  test('a clean round is its one line', () => {
    const r = lntt(['--base', 'main'])
    assert.equal(r.code, 0, r.err)
    assert.equal(r.out.split('\n').length, 2, r.out)
    assert.equal(r.out, statusThings())
  })

  test('names a failed reviewer', () => {
    const r = lntt(['--base', 'main'], { FAKE_FAIL_REVIEW: '1' })
    assert.equal(r.code, 1)
    assert.equal(
      r.out,
      [
        'lntt review: feat/1/x: round 1 of 4, reviewed nothing, not clean; 0 open, 0 replied, 0 closed, 1 failed',
        '  code · claude sonnet failed: claude exited 1: boom',
        '',
      ].join('\n'),
    )
    assert.equal(r.out, statusThings())
  })

  test('names a lens read in part, and the lines stay in the state', () => {
    const r = lntt(['--base', 'main'], {
      FAKE_REVIEW: '- [warning] a.ts:1 — x — y\\n- [blocker] something went wrong',
      FAKE_VERIFY: 'confirmed\\nshown',
    })
    assert.equal(r.code, 1, r.err)
    assert.match(r.out, /^ {2}code · claude sonnet: 1 lines not read$/m)
    assert.equal(r.out, statusThings())
    assert.equal(query('.state.partial[0].lines[0]').out, '- [blocker] something went wrong\n')
  })

  test('names a finding that repeats a closed one; its text and the refuted ones are read with status', () => {
    const env = { FAKE_REVIEW: '- [warning] a.ts:1 — a may be 2 — check it', FAKE_VERIFY: 'refuted\\nthe point' }
    const first = lntt(['--base', 'main'], env)
    assert.equal(first.code, 0, first.err)
    assert.doesNotMatch(first.out, /a may be 2/, 'a refuted finding is nothing to do')
    assert.equal(query('.state.refuted[] | .what').out, 'a may be 2\n')

    writeFileSync(join(repo, 'a.ts'), 'export const a = 2\nexport const b = 1\n')
    git('commit', '-qam', 'b')
    const second = lntt(['--base', 'main'], env)
    assert.equal(second.code, 0, second.err)
    assert.match(second.out, /^ {2}f2 warning repeats f1 a\.ts:1 — a may be 2$/m)
    assert.equal(second.out, statusThings())
    assert.equal(query('.state.repeated[] | "\\(.id) \\(.closedBy) \\(.closedWhat)"').out, 'f2 f1 a may be 2\n')
  })

  test('--json is not a flag of a round; stderr still ends the round as it did', () => {
    const refused = lntt(['--json'])
    assert.equal(refused.code, 2)
    assert.equal(refused.out, '')
    const r = lntt(['--base', 'main'], blocker)
    assert.match(r.err, /round 1 done in \d+s: 1 findings, 0 refuted/)
    assert.match(r.err, /lntt review: branch total: 1 round/)
  })
})
