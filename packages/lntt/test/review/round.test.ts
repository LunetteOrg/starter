import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import type { ClosedFinding } from '../../src/review/domain/ledger.ts'
import type { CheckedFinding } from '../../src/review/domain/verdict.ts'
import { CONFIG, git, lntt, log, put, reading, repo, state, stateFile } from './harness.ts'

describe('lntt review with lntt check', () => {
  test('the decisions lens gets lntt check decisions; a finding on a line that does not exist never reaches a verifier', () => {
    writeFileSync(
      join(repo, '.agents/config.jsonc'),
      JSON.stringify({
        recording: { logs: { adr: { path: 'docs/adr', index: 'docs/adr/README.md' } } },
        delivery: {
          review: {
            reviewers: {
              decisions: { with: [{ kind: 'claude', model: 'haiku' }] },
              tests: { with: [] },
              code: { with: [{ kind: 'claude', model: 'sonnet' }] },
            },
            verify: { with: [{ kind: 'claude', model: 'opus' }] },
          },
        },
      }),
    )
    mkdirSync(join(repo, 'docs/adr'), { recursive: true })
    writeFileSync(join(repo, 'docs/adr/README.md'), '# Decisions\n')
    writeFileSync(join(repo, 'docs/adr/storage.md'), '# Storage\n')
    git('add', '-A')
    git('commit', '-qm', 'a record left out of its index')
    const prompts = join(repo, '.fakeprompts')
    writeFileSync(join(repo, '.gitignore'), `${readFileSync(join(repo, '.gitignore'), 'utf8')}.fakeprompts\n`)
    git('commit', '-qam', 'ignore the prompts')
    const r = lntt(['--base', 'main'], {
      FAKE_PROMPTS: prompts,
      FAKE_REVIEW_sonnet: '- [blocker] a.ts:40 — an invented line — fix',
    })
    assert.match(r.err, /before the reviewers: lntt check decisions/)
    const decisions = readFileSync(prompts, 'utf8')
      .split('\n=====\n')
      .find((p) => p.includes('Lens: decisions')) as string
    assert.match(decisions, /"check":"index","status":"FAIL","path":"docs\/adr\/storage\.md"/)
    assert.match(decisions, /"check":"inventory","status":"INFO","path":"docs\/adr\/storage\.md"/)
    const result = reading()
    assert.deepEqual(result.findings, [])
    assert.deepEqual(
      result.refuted.map((f: { proofs: { by: string; proof: string }[] }) => f.proofs),
      [[{ by: 'lntt check cite', outcome: 'refuted', proof: 'a.ts:40: no line 40: the file has 1 line' }]],
    )
    assert.doesNotMatch(readFileSync(log, 'utf8'), /^VERIFY/m)
    assert.equal(r.code, 0, r.err)
  })
})

describe('lntt review, a round', () => {
  test('a clean round: exit 0, its summary on stdout, the head saved as reviewed', () => {
    const r = lntt(['--base', 'main'])
    assert.equal(r.code, 0, r.err)
    assert.match(r.out, /^lntt review: feat\/1\/x: round 1 of 4, reviewed \w+, clean; 0 open, 0 replied, 0 closed/)
    assert.deepEqual(reading().findings, [])
    assert.match(r.err, /round 1 done/)
    assert.match(r.err, /the diff goes to: anthropic \(claude\)/)
    assert.equal(state().reviewed, git('rev-parse', '--short', 'HEAD'))
    assert.match(
      readFileSync(log, 'utf8'),
      /^REVIEW -p --output-format json --tools Read,Grep,Glob --strict-mcp-config/m,
    )
  })

  test('a confirmed blocker exits 1; withdrawn by its reviewer, the next round is clean', () => {
    const env = { FAKE_REVIEW: '- [blocker] a.ts:1 — wrong — fix', FAKE_VERIFY: 'confirmed\\na.ts:1 shows it' }
    const r = lntt(['--base', 'main'], env)
    assert.equal(r.code, 1, r.err)
    const finding = reading().findings[0]
    assert.deepEqual([finding.id, finding.verdict], ['f1', 'confirmed'])

    const reply = lntt(['reply', 'f1', 'line 1 is the point'], { FAKE_REPLY: 'withdrawn\\nfair' })
    assert.equal(reply.code, 0, reply.err)
    assert.equal(JSON.parse(reply.out).withdrawn, true)
    const session = finding.foundBy[0].session
    assert.match(readFileSync(log, 'utf8'), new RegExp(`^REPLY .*--resume ${session}$`, 'm'))

    const again = lntt(['--base', 'main'])
    assert.equal(again.code, 0, again.err)
  })

  test('a pre-existing finding on a line the branch did not write: open, verified by nobody, kept in the ledger until a reply ends it', () => {
    git('switch', '-q', 'main')
    writeFileSync(join(repo, 'c.md'), 'one\nOrca 1.2\nthree\n')
    git('add', 'c.md')
    git('commit', '-qm', 'a record on main')
    git('switch', '-q', 'feat/1/x')
    git('merge', '-q', '--no-edit', 'main')
    // A user's diff.noprefix changes nothing: lntt names the prefixes it reads.
    git('config', 'diff.noprefix', 'true')
    const r = lntt(['--base', 'main'], {
      FAKE_REVIEW: '- [warning] [pre-existing] c.md:2 — Orca 1.2 is stale — update',
    })
    assert.equal(r.code, 1, r.err)
    assert.match(r.out, /, not clean; 1 open \(0 blocking, 1 pre-existing\), 0 replied, 0 closed,/)
    assert.match(r.out, /^ {2}pre-existing f1 warning c\.md:2 — Orca 1\.2 is stale$/m)
    assert.doesNotMatch(readFileSync(log, 'utf8'), /^VERIFY/m)
    const result = reading()
    assert.deepEqual(
      result.preexisting.map((c: ClosedFinding) => [c.id, c.outcome, c.cited]),
      [['f1', 'pre-existing', 'Orca 1.2']],
    )
    const early = lntt(['reply', 'f1', '--fixed'])
    assert.match(early.err, /error: f1: no commit since the round that found it/)

    // The same mark on a line the branch changed is dropped: verified, and it blocks.
    // A diff with a header lntt cannot read (git quotes a control character in octal): no
    // line is known untouched, so the mark on c.md:3 is dropped too.
    writeFileSync(join(repo, 'a.ts'), 'export const a = 3\n')
    writeFileSync(join(repo, 'odd\u0001name.md'), 'x\n')
    git('add', '-A')
    git('commit', '-qm', 'touch a.ts again')
    const again = lntt(['--base', 'main'], {
      FAKE_REVIEW: '- [warning] [pre-existing] a.ts:1 — w — a\\n- [warning] [pre-existing] c.md:3 — t — a',
      FAKE_VERIFY: 'confirmed\\np',
    })
    assert.equal(again.code, 1, again.err)
    assert.deepEqual(
      reading().open.map((f: CheckedFinding) => [f.path, f.verdict, f.preexisting]),
      [
        ['a.ts', 'confirmed', undefined],
        ['c.md', 'confirmed', undefined],
        ['c.md', undefined, true],
      ],
    )
    assert.match(again.out, /^ {2}pre-existing f1 warning c\.md:2 — Orca 1\.2 is stale$/m, 'still listed')
    const status = lntt(['status'])
    assert.match(status.out, /^ {2}pre-existing f1 warning c\.md:2 — Orca 1\.2 is stale$/m)
    assert.deepEqual(
      reading().preexisting.map((c: ClosedFinding) => c.id),
      ['f1'],
    )

    // A round with a failure writes no ledger: what it found pre-existing is listed all the same.
    const failed = state()
    failed.result.preexisting = [{ ...result.preexisting[0], id: 'f9' }]
    put(stateFile(), JSON.stringify(failed))
    assert.match(lntt(['status']).out, /^ {2}pre-existing f9 warning c\.md:2 — Orca 1\.2 is stale$/m)
  })
})

describe("lntt review, with the project's phase", () => {
  const phased = (phase: string | undefined) => {
    const config = JSON.parse(CONFIG)
    if (phase !== undefined) config.project = { phase }
    writeFileSync(join(repo, '.agents/config.jsonc'), JSON.stringify(config))
    git('commit', '-qam', `phase ${phase}`)
  }

  test('in development the reviewers and the verifiers read what is not a finding before production', () => {
    phased('development')
    const prompts = join(repo, '.git/prompts')
    const r = lntt(['--base', 'main'], { FAKE_REVIEW: '- [warning] a.ts:1 — w — a', FAKE_PROMPTS: prompts })
    assert.equal(r.code, 1, r.err)
    const read = readFileSync(prompts, 'utf8')
      .split('\n=====\n')
      .filter((p) => p.trim())
    assert.ok(read.some((p) => p.startsWith('You are reviewing')))
    assert.ok(read.some((p) => p.startsWith('You are checking')))
    for (const p of read) assert.match(p, /## Before production[\s\S]*Not a finding yet[\s\S]*Findings anyway/)
  })

  test('in production, or with no phase, they do not', () => {
    for (const phase of ['production', undefined]) {
      phased(phase)
      const prompts = join(repo, '.git/prompts')
      writeFileSync(prompts, '')
      const r = lntt(['--base', 'main'], { FAKE_REVIEW: '- [warning] a.ts:1 — w — a', FAKE_PROMPTS: prompts })
      assert.equal(r.code, 1, r.err)
      assert.match(readFileSync(prompts, 'utf8'), /You are reviewing[\s\S]*You are checking/)
      assert.doesNotMatch(readFileSync(prompts, 'utf8'), /Before production/, String(phase))
    }
  })
})
