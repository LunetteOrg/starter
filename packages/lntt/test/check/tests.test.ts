import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Result } from '../../src/check/domain/results.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const BIN = resolve(HERE, '../../bin/lntt.ts')
const FIXTURES = join(HERE, '../fixtures/tests')

let repo: string

function git(...args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
    cwd: repo,
    encoding: 'utf8',
  }).trim()
}

function project(fixture: string): void {
  cpSync(join(FIXTURES, fixture), repo, { recursive: true })
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('commit', '-q', '-m', 'init')
}

function results(args: string[]): { status: number | null; results: Result[] } {
  const r = spawnSync(process.execPath, [BIN, ...args, '--json'], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(repo) },
  })
  return {
    status: r.status,
    results: r.stdout
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Result),
  }
}

function fails(list: Result[], check: string): string[] {
  return list
    .filter((r) => r.check === check && r.status === 'FAIL')
    .map((r) => `${r.path}:${r.line}`)
    .sort()
}

beforeEach(() => {
  repo = realpathSync(mkdtempSync(join(tmpdir(), 'lntt-tests-check-')))
})

afterEach(() => {
  rmSync(repo, { recursive: true, force: true })
})

describe('lntt check tests levels', () => {
  test('passes on tests each at one level, and reports the pyramid as information', () => {
    project('clean')
    const r = results(['check', 'tests', 'levels'])
    assert.equal(r.status, 0)
    assert.deepEqual(
      r.results.filter((x) => x.status === 'PASS').map((x) => x.message),
      ['1 test files, each at exactly one level (unit, component, integration) and opening its harness'],
    )
    assert.deepEqual(
      r.results.filter((x) => x.status === 'INFO').map((x) => x.message),
      [
        'unit (node): 1 tests in 1 files',
        'component (jsdom): 0 tests in 0 files',
        'integration (node and a real Postgres): 0 tests in 0 files',
      ],
    )
  })

  test('fails a file at no level, a file at two, and a test that does not open its harness', () => {
    project('defects')
    const r = results(['check', 'tests', 'levels'])
    assert.equal(r.status, 1)
    assert.deepEqual(fails(r.results, 'levels'), [
      'test/integration/no-harness.test.ts:1',
      'test/misc/stray.test.ts:1',
      'test/ui/shared.test.tsx:1',
    ])
    const messages = r.results.map((x) => x.message).join('\n')
    assert.match(messages, /at no level \(unit, component, component-extra, integration\)/)
    assert.match(messages, /at 2 levels \(component, component-extra\)/)
    assert.match(messages, /does not open its harness \(tx, withTestDb\)/)
  })

  test('with --base the pyramid says what the diff adds to each level', () => {
    project('clean')
    writeFileSync(
      join(repo, 'test/unit/more.test.ts'),
      "import { test } from 'node:test'\ntest('a', () => {})\ntest('b', () => {})\n",
    )
    const r = results(['check', 'tests', 'levels', '--base', 'HEAD'])
    assert.ok(
      r.results.some((x) => x.message === 'unit (node): 3 tests in 2 files; the diff adds 2 tests in 1 files'),
      r.results.map((x) => x.message).join('\n'),
    )
  })
})

describe('lntt check tests focus', () => {
  test('finds a .only, a .skip, a todo and a test with no assertion, at their lines', () => {
    project('defects')
    const r = results(['check', 'tests', 'focus'])
    assert.equal(r.status, 1)
    assert.deepEqual(fails(r.results, 'focus'), [
      'test/unit/focus.test.ts:13',
      'test/unit/focus.test.ts:15',
      'test/unit/focus.test.ts:5',
      'test/unit/focus.test.ts:9',
    ])
    const at = (line: number) => r.results.find((x) => x.line === line)?.message
    assert.match(at(5) ?? '', /\.only/)
    assert.match(at(9) ?? '', /skipped/)
    assert.match(at(13) ?? '', /todo/)
    assert.match(at(15) ?? '', /no assertion/)
  })

  test("with --base a skip or a todo that was already there is not the diff's", () => {
    project('defects')
    writeFileSync(join(repo, 'test/unit/new.test.ts'), "import { test } from 'node:test'\ntest.skip('x', () => {})\n")
    const r = results(['check', 'tests', 'focus', '--base', 'HEAD'])
    // the file the diff touches only: new.test.ts, whose skip is new
    assert.deepEqual(fails(r.results, 'focus'), ['test/unit/new.test.ts:2'])
  })
})

describe('lntt check tests rules', () => {
  test('finds what a rule forbids, cites what the suite already asserts, fails a rule whose record is gone', () => {
    project('defects')
    const r = results(['check', 'tests', 'rules'])
    assert.equal(r.status, 1)
    assert.deepEqual(
      r.results.filter((x) => x.status === 'FAIL').map((x) => `${x.path}:${x.line}`),
      ['test/unit/mocks.test.ts:4', 'null:null'],
    )
    const mock = r.results.find((x) => x.path === 'test/unit/mocks.test.ts')
    assert.match(
      mock?.message ?? '',
      /rule module-mock \(docs\/adr\/test\.md#3-no-module-mocks\): no module-level vi\.mock/,
    )
    const cited = r.results.find((x) => x.status === 'INFO')
    assert.equal(cited?.path, 'test/unit/waits.arch.test.ts')
    assert.match(
      cited?.message ?? '',
      /rule bare-wait .* is asserted by test\/unit\/waits\.arch\.test\.ts: not checked again/,
    )
    // waiting.test.ts holds the pattern bare-wait forbids, and the rule is not run on it
    assert.ok(!r.results.some((x) => x.path === 'test/unit/waiting.test.ts'))
    assert.match(r.results.map((x) => x.message).join('\n'), /orphan-record .*the record behind the rule is not there/)
  })
})

describe('lntt check tests touched', () => {
  const COVERAGE =
    'node --test --experimental-test-coverage --test-reporter=lcov --test-reporter-destination={out}/lcov.info {files}'

  function changeProject(level: Record<string, unknown> = {}): void {
    project('price')
    const config = JSON.stringify({
      tests: {
        levels: [{ name: 'unit', files: ['test/*.test.ts'], run: 'node --test {files}', coverage: COVERAGE, ...level }],
      },
    })
    writeFileSync(join(repo, '.agents/config.jsonc'), config)
    git('commit', '-qam', 'coverage')
  }

  // A committed change to next() (line 11), the line no committed test runs.
  function changeNext(): void {
    writeFileSync(
      join(repo, 'src/price.ts'),
      readFileSync(join(repo, 'src/price.ts'), 'utf8').replace('n + 1', 'n + 2'),
    )
    git('commit', '-qam', 'change')
  }

  const worktrees = () => git('worktree', 'list').split('\n').length

  test('says which tests run the changed lines, from coverage, and which lines no test runs', () => {
    changeProject()
    writeFileSync(
      join(repo, 'src/price.ts'),
      `${'export const added = 1\n'}${(execFileSync('cat', [join(repo, 'src/price.ts')], { encoding: 'utf8' }) as string).replace('n + 1', 'n + 2')}`,
    )
    git('commit', '-qam', 'change')
    const r = results(['check', 'tests', 'touched', '--base', 'HEAD~1'])
    assert.equal(r.status, 0)
    const price = r.results.find((x) => x.path === 'src/price.ts')
    assert.equal(price?.status, 'INFO')
    // line 1 is module top-level code, run when the test imports the file; line 12 is
    // the body of next(), which no test calls
    assert.match(price?.message ?? '', /lines 1: test\/price\.test\.ts/)
    assert.match(price?.message ?? '', /lines 12: no test runs them/)
  })

  test('coverage runs the uncommitted work: an edited test file runs the line, a deleted one runs nothing', () => {
    changeProject()
    const nextTest = (body: string) =>
      writeFileSync(
        join(repo, 'test/next.test.ts'),
        `import assert from 'node:assert/strict'\nimport { test } from 'node:test'\nimport { next } from '../src/price.ts'\ntest('next', () => {\n  ${body}\n})\n`,
      )
    // Committed, the test of next() does not call it.
    nextTest('assert.equal(typeof next, "function")')
    git('add', 'test/next.test.ts')
    writeFileSync(
      join(repo, 'src/price.ts'),
      readFileSync(join(repo, 'src/price.ts'), 'utf8').replace("'big'", "'large'"),
    )
    changeNext()
    // Uncommitted: the test calls next(), and the test of line 7 is deleted.
    nextTest('assert.equal(next(1), 3)')
    rmSync(join(repo, 'test/price.test.ts'))
    const r = results(['check', 'tests', 'touched', '--base', 'HEAD~1'])
    assert.equal(r.status, 0)
    const message = r.results.find((x) => x.path === 'src/price.ts')?.message ?? ''
    assert.match(message, /lines 11: test\/next\.test\.ts/)
    // line 7 only the deleted test/price.test.ts ran
    assert.match(message, /lines 7: no test runs them/)
    assert.deepStrictEqual(
      git('status', '--porcelain')
        .split('\n')
        .map((l) => l.trim()),
      ['M test/next.test.ts', 'D test/price.test.ts'],
      'the working tree is left as it was',
    )
    assert.equal(worktrees(), 1, 'no scratch worktree is left registered')
  })

  test('a scratch worktree an earlier run left registered is gone after the next run', () => {
    changeProject()
    changeNext()
    const stale = join(realpathSync(tmpdir()), `lntt-scratch-stale-${process.pid}`)
    git('worktree', 'add', '--detach', '-q', join(stale, 'tree'), 'HEAD')
    rmSync(stale, { recursive: true, force: true })
    assert.equal(worktrees(), 2, 'registered, its folder gone')
    assert.equal(results(['check', 'tests', 'touched', '--base', 'HEAD~1']).status, 0)
    assert.equal(worktrees(), 1)
  })

  test('a test file that outlasts its level timeoutSeconds is stopped: its tests come from imports, and the message says it timed out', () => {
    changeProject({ coverage: 'sleep 60 # {files} {out}', timeoutSeconds: 1 })
    changeNext()
    const started = Date.now()
    const r = results(['check', 'tests', 'touched', '--base', 'HEAD~1'])
    assert.ok(Date.now() - started < 30_000, 'each file stops at its one second')
    assert.equal(r.status, 0)
    assert.match(
      r.results.find((x) => x.path === 'src/price.ts')?.message ?? '',
      /lines 11: tests that import it, from imports \(coverage timed out after 1 s: test\/price\.test\.ts\): test\/price\.test\.ts/,
    )
  })

  const alive = (pid: number) => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
  const until = async (what: string, ok: () => boolean) => {
    for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 50))
    assert.ok(ok(), what)
  }

  // Every command on Effect exits 130 on an interrupt, whichever the signal (src/run-command.ts).
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    test(`${signal} stops the run: exit 130, no scratch worktree, no test left running`, async () => {
      const pidfile = join(tmpdir(), `lntt-pid-${process.pid}-${signal}`)
      rmSync(pidfile, { force: true })
      // The shell stays, and the sleep is its child: the group is stopped, not one pid.
      changeProject({ coverage: `sleep 60 & echo $! > '${pidfile}'; wait # {files} {out}` })
      changeNext()
      const child = spawn(process.execPath, [BIN, 'check', 'tests', 'touched', '--base', 'HEAD~1'], {
        cwd: repo,
        stdio: 'ignore',
        env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(repo) },
      })
      const closed = new Promise<number | null>((resolve) => child.on('close', resolve))
      try {
        await until('the tests started', () => existsSync(pidfile) && readFileSync(pidfile, 'utf8').trim() !== '')
        const tests = Number(readFileSync(pidfile, 'utf8').trim())
        const scratch = git('worktree', 'list', '--porcelain')
          .split('\n')
          .find((l) => l.startsWith('worktree ') && l.includes('/lntt-scratch-'))
          ?.slice('worktree '.length)
        assert.ok(scratch, 'the scratch worktree is registered while the tests run')
        child.kill(signal)
        assert.equal(await closed, 130)
        assert.equal(worktrees(), 1, 'no scratch worktree is left registered')
        assert.equal(existsSync(dirname(scratch as string)), false, 'the scratch folder is gone')
        await until('the tests are stopped', () => !alive(tests))
      } finally {
        child.kill('SIGKILL')
        // The sleep too, if an assertion failed before the group was stopped.
        const sleep = existsSync(pidfile) ? Number(readFileSync(pidfile, 'utf8').trim()) : 0
        rmSync(pidfile, { force: true })
        try {
          if (sleep > 0) process.kill(sleep, 'SIGKILL')
        } catch {
          // gone already (ESRCH): nothing to stop, and the assertion's error stays the one reported
        }
      }
    })
  }
})
