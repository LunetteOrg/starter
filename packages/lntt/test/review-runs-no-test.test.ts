import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Checked } from '../src/lib/index.ts'
import type { PromptValues } from '../src/review/prompts/fill.ts'
import { renderReviewPrompt as renderReview } from '../src/review/prompts/review.ts'
import { TEMPLATES } from '../src/testing/templates.ts'

// The prompts filled from lntt's own texts (agents/).
const renderReviewPrompt = (lens: string, values: Omit<PromptValues, 'templates'>, brief?: string) =>
  renderReview(lens, { templates: TEMPLATES, ...values }, brief)

const HERE = dirname(fileURLToPath(import.meta.url))
const BIN = resolve(HERE, '../bin/lntt.ts')

describe('the tests lens', () => {
  test('asks for a note in words on what a test would not catch, with nothing to run', () => {
    const prompt = renderReviewPrompt('tests', { base: 'b', head: 'h', files: ['a.test.ts'], diff: '', records: '' })
    assert.match(prompt, /- \[note\] path:line — no test fails when <the change to the line> — <the test to add>\n/)
    assert.doesNotMatch(prompt, /mutate:|tests mutate|by hand/)
  })
})

// Through lntt review: a fake claude proposes findings on the tests; the project's test commands and git's
// post-checkout hook (which `git worktree add` runs) write to a log that must stay empty.
const FAKE_CLAUDE = `#!/usr/bin/env node
import fs from 'node:fs'
let prompt = ''
process.stdin.on('data', (d) => (prompt += d)).on('end', () => {
  const kind = prompt.startsWith('You are reviewing') ? 'REVIEW' : 'VERIFY'
  fs.appendFileSync(process.env.FAKE_LOG, kind + '\\n')
  if (kind === 'REVIEW') fs.writeFileSync(process.env.FAKE_PROMPT, prompt)
  const result = process.env['FAKE_' + kind] || 'no findings'
  process.stdout.write(JSON.stringify({ result: result.replace(/\\\\n/g, '\\n'), session_id: 's', is_error: false }))
})
`

describe('lntt review runs no test', () => {
  let repo: string

  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()

  beforeEach(() => {
    repo = realpathSync(mkdtempSync(join(tmpdir(), 'lntt-review-no-test-')))
    cpSync(join(HERE, 'fixtures/tests/price'), repo, { recursive: true })
    mkdirSync(join(repo, '.fakebin'))
    mkdirSync(join(repo, '.tmp'))
    writeFileSync(join(repo, '.fakebin/claude'), FAKE_CLAUDE)
    chmodSync(join(repo, '.fakebin/claude'), 0o755)
    writeFileSync(join(repo, '.fakelog'), '')
    writeFileSync(join(repo, '.runlog'), '')
    writeFileSync(join(repo, '.gitignore'), '.fakebin\n.fakelog\n.fakeprompt\n.runlog\n.tmp\n')
    const log = join(repo, '.runlog')
    const config = {
      tests: {
        levels: [
          {
            name: 'unit',
            files: ['test/*.test.ts'],
            run: `echo run >> '${log}' && node --test {files}`,
            coverage: `echo coverage >> '${log}' && node --test --experimental-test-coverage --test-reporter=lcov --test-reporter-destination={out}/lcov.info {files}`,
          },
        ],
      },
      delivery: {
        review: {
          reviewers: {
            decisions: { with: [] },
            code: { with: [] },
            tests: { with: [{ kind: 'claude', model: 'sonnet' }] },
          },
          verify: { with: [{ kind: 'claude', model: 'opus' }] },
        },
      },
    }
    writeFileSync(join(repo, '.agents/config.jsonc'), JSON.stringify(config))
    git('init', '-q', '-b', 'main')
    git('config', 'user.email', 't@t')
    git('config', 'user.name', 't')
    git('add', '-A')
    git('commit', '-qm', 'base')
    // The clone has fetched main: the round reads from origin/main.
    git('update-ref', 'refs/remotes/origin/main', 'main')
    git('switch', '-qc', 'feat/1/x')
    // A source line and its test both change: the lens has both to read.
    writeFileSync(join(repo, 'src/price.ts'), `// changed\n${readFileSync(join(repo, 'src/price.ts'), 'utf8')}`)
    writeFileSync(
      join(repo, 'test/price.test.ts'),
      `${readFileSync(join(repo, 'test/price.test.ts'), 'utf8')}\n// one more\n`,
    )
    git('commit', '-qam', 'change')
    // From here on, a worktree added in this repository leaves a line in the log.
    writeFileSync(join(repo, '.git/hooks/post-checkout'), `#!/bin/sh\necho worktree >> '${log}'\n`)
    chmodSync(join(repo, '.git/hooks/post-checkout'), 0o755)
  })

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true })
  })

  test('a round of the tests lens starts no test process and adds no worktree; the prompt holds the static checks', () => {
    const review = [
      '- [warning] src/price.ts:8 — the boundary is untested — assert 100',
      '- [note] src/price.ts:4 — no test fails when the discount goes — assert a member total',
    ].join('\\n')
    const r = spawnSync(process.execPath, [BIN, 'review'], {
      cwd: repo,
      encoding: 'utf8',
      timeout: 120_000,
      env: {
        HOME: repo,
        TMPDIR: join(repo, '.tmp'),
        PATH: [join(repo, '.fakebin'), dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
        FAKE_LOG: join(repo, '.fakelog'),
        FAKE_PROMPT: join(repo, '.fakeprompt'),
        FAKE_REVIEW: review,
        FAKE_VERIFY: 'confirmed\\nsrc/price.ts:8 reads it',
      },
    })
    assert.equal(r.status, 1, r.stderr)
    assert.equal(readFileSync(join(repo, '.runlog'), 'utf8'), '')
    assert.equal(git('worktree', 'list').split('\n').length, 1)
    const prompt = readFileSync(join(repo, '.fakeprompt'), 'utf8')
    const checks = [...prompt.matchAll(/"area":"tests","check":"(\w+)"/g)].map((m) => m[1])
    assert.deepEqual([...new Set(checks)], ['levels', 'focus', 'rules'])
    const { findings } = JSON.parse(
      spawnSync(process.execPath, [BIN, 'review', 'status', '--json'], {
        cwd: repo,
        encoding: 'utf8',
        env: { HOME: repo, PATH: [dirname(process.execPath), '/usr/bin', '/bin'].join(':') },
      }).stdout,
    ).state as { findings: Checked[] }
    assert.deepEqual(
      findings.map((f) => [f.severity, f.verdict, f.proofs.map((p) => p.by)]),
      [
        ['warning', 'confirmed', ['claude opus']],
        ['note', 'unverified', []],
      ],
    )
    assert.equal(git('status', '--porcelain'), '')
  })
})
