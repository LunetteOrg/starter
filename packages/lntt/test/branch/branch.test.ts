import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, closeSync, mkdirSync, mkdtempSync, openSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { type Clone, clone } from '../clone.ts'
import { lateWriter } from '../late-writer.ts'

const BIN = resolve(dirname(fileURLToPath(import.meta.url)), '../../bin/lntt.ts')

let tmp: string
let stubs: string
let repo: string

// A fake CLI that prints a fixed answer, whatever it is asked.
function stub(name: string, output: string): void {
  writeFileSync(join(stubs, name), `#!/bin/sh\ncat <<'EOF'\n${output}\nEOF\n`)
  chmodSync(join(stubs, name), 0o755)
}

const ISSUE_77 = JSON.stringify({
  number: 77,
  title: 'Branch names follow type/issue/slug whatever tool creates the worktree',
  labels: [{ name: 'enhancement' }],
  type: null,
})

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
}

// No Orca or Herdr variables leak from the session running the tests.
function lntt(args: string[], env: Record<string, string> = {}) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCA_|HERDR_|TERM_PROGRAM)/.test(k)))
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...clean, PATH: `${stubs}:${process.env.PATH}`, ...env },
  })
}

beforeEach(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lntt-branch-')))
  stubs = join(tmp, 'bin')
  repo = join(tmp, 'repo')
  mkdirSync(stubs)
  mkdirSync(join(repo, '.agents'), { recursive: true })
  writeFileSync(join(repo, '.agents/config.jsonc'), '{}')
  git('init', '-q', '-b', 'main')
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init')
})

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true })
})

describe('lntt branch name', () => {
  test('from the issue: its type, its number, a slug of its title', () => {
    stub('gh', ISSUE_77)
    const r = lntt(['branch', 'name', '--issue', '77'])
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout.trim(), 'feat/77/branch-names-follow-type')
  })

  test('without an issue: type and slug are required', () => {
    assert.equal(
      lntt(['branch', 'name', '--type', 'docs', '--slug', 'version-numbering']).stdout.trim(),
      'docs/no-issue/version-numbering',
    )
    assert.equal(lntt(['branch', 'name', '--type', 'docs']).status, 2)
  })
})

describe('lntt branch check --pre-push', () => {
  const ZERO = '0000000000000000000000000000000000000000'
  const SHA = '1111111111111111111111111111111111111111'
  const push = (input: string) =>
    spawnSync(process.execPath, [BIN, 'branch', 'check', '--pre-push'], { cwd: repo, encoding: 'utf8', input })

  test('checks the branches being pushed, not the one checked out', () => {
    const r = push(`refs/heads/main ${SHA} refs/heads/wip ${ZERO}\n`)
    assert.equal(r.status, 1)
    assert.match(r.stderr, /wip/)
    assert.equal(push(`refs/heads/x ${SHA} refs/heads/feat/1/ok ${ZERO}\n`).status, 0)
  })

  test('a stdin it cannot read is one line and exit 1', () => {
    // A directory as stdin: a read of it fails with EISDIR.
    const directory = openSync(tmp, 'r')
    const r = spawnSync(process.execPath, [BIN, 'branch', 'check', '--pre-push'], {
      cwd: repo,
      encoding: 'utf8',
      stdio: [directory, 'pipe', 'pipe'],
    })
    closeSync(directory)
    assert.equal(r.status, 1, r.stderr)
    assert.match(r.stderr, /^lntt branch: cannot read the pushed refs from stdin: EISDIR\b/)
    assert.equal(r.stderr.trim().split('\n').length, 1)
  })
})

describe('lntt branch check', () => {
  test('passes on the convention, fails elsewhere with the expected name', () => {
    git('switch', '-q', '-c', 'feat/77/branch-names')
    assert.equal(lntt(['branch', 'check']).status, 0)
    const r = lntt(['branch', 'check', '--branch', 'ilmeskio/feat-77-branch-names'])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /rename it: git branch -m feat\/77\/branch-names/)
  })
})

describe('lntt branch rename', () => {
  test('reads the convention back from a flattened name', () => {
    git('switch', '-q', '-c', 'ilmeskio/chore-98-orca-yaml')
    const r = lntt(['branch', 'rename'])
    assert.equal(r.status, 0, r.stderr)
    assert.equal(git('branch', '--show-current'), 'chore/98/orca-yaml')
  })

  test('in Orca, builds the name from the linked issue', () => {
    git('switch', '-q', '-c', 'ilmeskio/probe-a')
    stub('gh', ISSUE_77)
    stub('orca', JSON.stringify({ ok: true, result: { worktree: { linkedIssue: 77 } } }))
    const r = lntt(['branch', 'rename'], { TERM_PROGRAM: 'Orca', ORCA_WORKTREE_ID: 'r::/p' })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(git('branch', '--show-current'), 'feat/77/branch-names-follow-type')
  })
})

describe('lntt branch check on a detached HEAD', () => {
  let c: Clone

  beforeEach(() => {
    c = clone(join(tmp, 'c'), { '.agents/config.jsonc': '{}' })
    repo = c.repo
  })

  test("at a candidate's head: the candidate's name, which passes", () => {
    c.git('switch', '-q', '--detach', 'origin/candidate/13')
    const r = lntt(['branch', 'check'])
    assert.equal(r.status, 0, r.stderr)
  })

  test("at the head of a candidate under the configured prefix: that candidate's name", () => {
    writeFileSync(join(repo, '.agents/config.jsonc'), JSON.stringify({ delivery: { candidate: { prefix: 'rc/' } } }))
    c.git('update-ref', 'refs/remotes/origin/rc/2', 'origin/candidate/13')
    c.git('update-ref', '-d', 'refs/remotes/origin/candidate/13')
    c.git('switch', '-q', '--detach', 'refs/remotes/origin/rc/2')
    const r = lntt(['branch', 'check'])
    assert.equal(r.status, 0, r.stderr)
  })

  test('anywhere else: fails, and says HEAD is detached', () => {
    c.git('switch', '-q', '--detach', 'origin/main')
    const r = lntt(['branch', 'check'])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /HEAD is detached/)
  })
})

// A command that reads stdin waits for a writer that starts late and reads to its end.
describe('lntt branch reads stdin to its end from a writer that starts late', () => {
  let tmp: string
  beforeEach(() => {
    tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lntt-stdin-')))
  })
  afterEach(() => rmSync(tmp, { recursive: true, force: true }))

  test('lntt branch check --pre-push', async () => {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: tmp, stdio: 'ignore' })
    git('init', '-q', '-b', 'main')
    const ZERO = '0'.repeat(40)
    const SHA = '1'.repeat(40)
    // The branch named on the second line is past the middle of the input: a read cut at the
    // first piece never sees it.
    const input = `refs/heads/a ${SHA} refs/heads/feat/1/ok ${ZERO}\nrefs/heads/b ${SHA} refs/heads/wip ${ZERO}\n`
    const r = await lateWriter(['branch', 'check', '--pre-push'], tmp, input)
    assert.equal(r.status, 1, r.stderr)
    assert.match(r.stderr, /wip/)
  })
})
