import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { type Clone, clone } from '../clone.ts'
import { git, repo, write } from './helpers.ts'

const BIN = resolve(dirname(fileURLToPath(import.meta.url)), '../../bin/lntt.ts')

const CI = `
on:
  pull_request:
    branches: [main]
jobs:
  ci:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - run: echo lint >> "$RUNNER_LOG"
      - run: test -f must-exist
`

const RELEASE = `
on: [pull_request]
jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - run: echo published >> "$RUNNER_LOG"
        env:
          NPM_TOKEN: \${{ secrets.NPM_TOKEN }}
`

let root: string
// The ci:local run under test may still be writing its lock or its guard when a test
// removes a folder: the removal tries again before it fails.
const RETRY = { maxRetries: 10, retryDelay: 50 } as const
afterEach(() => rmSync(root, { recursive: true, force: true, ...RETRY }))

// The lock lives in the test repository, never in the machine's cache.
const env = () => ({
  ...process.env,
  RUNNER_LOG: join(root, '.git', 'runner.log'),
  LNTT_CI_LOCK_DIR: join(root, '.git', 'locks'),
  LNTT_CI_LOCK_POLL_MS: '100',
})

function ci(...args: string[]) {
  return spawnSync(process.execPath, [BIN, 'ci', ...args], { cwd: root, encoding: 'utf8', env: env() })
}

// A run in the background: its output so far, and its exit code and output once it ends.
function background(...args: string[]) {
  return backgroundWith({}, ...args)
}

function backgroundWith(extra: Record<string, string>, ...args: string[]) {
  const child = spawn(process.execPath, [BIN, 'ci', ...args], { cwd: root, env: { ...env(), ...extra } })
  const out = { stdout: '', stderr: '' }
  child.stdout.on('data', (chunk) => {
    out.stdout += chunk
  })
  child.stderr.on('data', (chunk) => {
    out.stderr += chunk
  })
  const done = new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) =>
    child.on('close', (status) => resolve({ status, ...out })),
  )
  return { child, out, done }
}

async function until(condition: () => boolean, ms = 20_000): Promise<void> {
  const end = Date.now() + ms
  while (!condition()) {
    if (Date.now() > end) assert.fail('condition not met in time')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

describe('lntt ci local', () => {
  test('--list shows each job, what the cloud runs and what runs locally', () => {
    root = repo({ '.github/workflows/ci.yml': CI })
    const out = ci('local', '--list')
    assert.equal(out.status, 0, out.stderr)
    assert.match(out.stdout, /pull request feat\/x → main/)
    assert.match(out.stdout, /ci\.yml\/ci .* runs locally/)
    assert.match(out.stdout, /uses: actions\/checkout@v7\n\s+→ no-op: the working tree is the checkout/)
  })

  test('a red step fails the run, and the report says which', () => {
    root = repo({ '.github/workflows/ci.yml': CI })
    const out = ci('local')
    assert.equal(out.status, 1)
    assert.match(out.stdout, /✖ ci\.yml\/ci/)
    assert.match(out.stdout, /✖ run: test -f must-exist/)
  })

  test('green, with an undeclared secret reported as not run; --strict fails on it; cloud-only passes', () => {
    root = repo({ '.github/workflows/ci.yml': CI, '.github/workflows/release.yml': RELEASE, 'must-exist': '' })
    let out = ci('local')
    assert.equal(out.status, 0, out.stdout + out.stderr)
    assert.match(out.stdout, /⚠ run: echo published .*secrets\.NPM_TOKEN/)
    assert.equal(ci('local', '--strict').status, 1)

    write(root, {
      '.agents/config.jsonc': JSON.stringify({ ci: { local: { cloudOnly: { 'release.yml': 'publishes to npm' } } } }),
    })
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', 'config')
    out = ci('local', '--strict')
    assert.equal(out.status, 0, out.stdout + out.stderr)
    assert.match(out.stdout, /☁ release\.yml\/release {2}cloud-only: publishes to npm/)
  })

  // The folder it starts in has a configuration of its own, which would leave the job to the cloud.
  test('started below the root, it runs the steps and reads the configuration at the root', () => {
    root = repo({
      '.github/workflows/ci.yml': `
on: [pull_request]
jobs:
  ci:
    runs-on: ubuntu-latest
    steps:
      - run: pwd -P >> "$RUNNER_LOG"
      - run: pwd -P >> "$RUNNER_LOG"
        working-directory: pkg
`,
      '.agents/config.jsonc': '{}',
      'pkg/.agents/config.jsonc': JSON.stringify({ ci: { local: { cloudOnly: { 'ci.yml/ci': 'nested' } } } }),
    })
    const out = spawnSync(process.execPath, [BIN, 'ci', 'local'], {
      cwd: join(root, 'pkg'),
      encoding: 'utf8',
      env: env(),
    })
    assert.equal(out.status, 0, out.stdout + out.stderr)
    assert.match(out.stdout, /✔ ci\.yml\/ci /)
    assert.equal(readFileSync(join(root, '.git', 'runner.log'), 'utf8'), `${root}\n${join(root, 'pkg')}\n`)
  })

  test('a usage error exits 2', () => {
    root = repo({})
    assert.equal(ci('nothing').status, 2)
    assert.equal(ci('local', '--event', 'release').status, 2)
  })
})

describe('the ci:local lock', () => {
  // With HOLD set, the step holds until the test creates the go file (30 s at most).
  const SLOW = `
on: pull_request
jobs:
  ci:
    runs-on: ubuntu-latest
    steps:
      - run: |
          echo start >> "$RUNNER_LOG"
          i=0; while [ -n "$HOLD" ] && [ ! -f "$RUNNER_LOG.go" ] && [ $i -lt 600 ]; do sleep 0.05; i=$((i+1)); done
          echo end >> "$RUNNER_LOG"
`
  const lock = () => join(root, '.git', 'locks', 'ci-local.lock')
  const go = () => writeFileSync(join(root, '.git', 'runner.log.go'), '')
  // The lock is taken and its step's process group recorded. The run rewrites the record
  // at the start and at the close of each step, so while a step is held back (a single
  // step, with HOLD set) it writes nothing more in the lock's folder. A test that removes
  // the folder before this can overlap the rewrite, which can put the record back.
  const held = () =>
    until(() => existsSync(lock()) && typeof JSON.parse(readFileSync(lock(), 'utf8')).group === 'number')

  test('two runs at once queue: the second says whom it waits for, then runs', async () => {
    root = repo({ '.github/workflows/ci.yml': SLOW })
    const first = backgroundWith({ HOLD: '1' }, 'local')
    await until(() => existsSync(lock()))
    const holder = JSON.parse(readFileSync(lock(), 'utf8'))
    assert.equal(holder.worktree, root)
    const second = background('local')
    await until(() => /waiting/.test(second.out.stderr))
    go()
    await first.done
    const released = Date.now()
    const [a, b] = await Promise.all([first.done, second.done])
    // It looks every LNTT_CI_LOCK_POLL_MS (100 ms here), not every 5 s.
    assert.ok(Date.now() - released < 4000, `the second run ended ${Date.now() - released} ms after the first`)
    assert.equal(a.status, 0, a.stdout + a.stderr)
    assert.equal(b.status, 0, b.stdout + b.stderr)
    assert.match(b.stderr, new RegExp(`waiting for the ci:local lock held by ${root} \\(pid ${holder.pid} on `))
    assert.match(b.stderr, /took the ci:local lock after/)
    assert.equal(readFileSync(join(root, '.git', 'runner.log'), 'utf8'), 'start\nend\nstart\nend\n')
    assert.deepEqual(readdirSync(join(root, '.git', 'locks')), [])
  })

  // A step that records its background child and holds; then a step and a job that must
  // not start once the run is interrupted.
  const INTERRUPTIBLE = `
on: pull_request
jobs:
  a:
    runs-on: ubuntu-latest
    steps:
      - run: (sleep 30; echo late >> "$RUNNER_LOG") & echo $! > "$RUNNER_LOG.child"; sleep 30
      - if: failure()
        run: echo after >> "$RUNNER_LOG"
  b:
    runs-on: ubuntu-latest
    needs: a
    if: always()
    steps:
      - run: echo b >> "$RUNNER_LOG"
`

  for (const [signal, code] of [
    ['SIGINT', 130],
    ['SIGTERM', 130],
    ['SIGHUP', 130],
    ['SIGQUIT', 130],
  ] as const) {
    test(`${signal} stops the running step with its children, starts nothing more, gives the lock back and exits ${code}`, async () => {
      root = repo({ '.github/workflows/ci.yml': INTERRUPTIBLE })
      const child = spawn(process.execPath, [BIN, 'ci', 'local'], { cwd: root, env: env() })
      let stderr = ''
      child.stderr.on('data', (chunk) => {
        stderr += chunk
      })
      const closed = new Promise<number | null>((resolve) => child.on('close', resolve))
      const pidFile = join(root, '.git', 'runner.log.child')
      await until(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8').endsWith('\n'))
      // The running step's group is in the lock's record.
      await held()
      child.kill(signal)
      assert.equal(await closed, code)
      assert.match(stderr, new RegExp(`lntt ci: interrupted \\(${signal}\\)`))
      assert.equal(existsSync(lock()), false)
      const background = Number(readFileSync(pidFile, 'utf8'))
      await until(() => {
        try {
          process.kill(background, 0)
          return false
        } catch {
          return true
        }
      })
      assert.equal(existsSync(join(root, '.git', 'runner.log')), false)
    })
  }

  test('a second signal changes nothing: one line, the first one’s exit code', async () => {
    // A step that ignores SIGTERM keeps the run stopping long enough for a second signal.
    root = repo({
      '.github/workflows/ci.yml': `
on: pull_request
jobs:
  a:
    runs-on: ubuntu-latest
    steps:
      - run: trap '' TERM; while true; do sleep 0.1; done
`,
    })
    const child = spawn(process.execPath, [BIN, 'ci', 'local'], { cwd: root, env: env() })
    let stderr = ''
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    const closed = new Promise<number | null>((resolve) => child.on('close', resolve))
    await held()
    child.kill('SIGINT')
    await until(() => /interrupted/.test(stderr))
    child.kill('SIGINT')
    assert.equal(await closed, 130)
    assert.equal(stderr.match(/lntt ci: interrupted \(SIGINT\)/g)?.length, 1, stderr)
  })

  test('an interrupt that cannot give the lock back still exits 130', async () => {
    root = repo({ '.github/workflows/ci.yml': SLOW })
    const first = backgroundWith({ HOLD: '1' }, 'local')
    await held()
    rmSync(join(root, '.git', 'locks'), { recursive: true, force: true, ...RETRY })
    first.child.kill('SIGINT')
    const a = await first.done
    assert.equal(a.status, 130, a.stdout + a.stderr)
    assert.equal(a.stderr.match(/cannot give the ci:local lock back/g)?.length, 1, a.stderr)
  })

  test('the run stops at the lock’s maximum hold time, counted from when it took the lock', async () => {
    root = repo({ '.github/workflows/ci.yml': `${SLOW}      - run: echo after >> "$RUNNER_LOG"\n` })
    // Once the jump file exists, the run's clock reads 121 minutes later.
    const jump = join(root, '.git', 'jump')
    const clock = `import { existsSync } from 'node:fs'
const now = Date.now
Date.now = () => now() + (existsSync(${JSON.stringify(jump)}) ? 121 * 60_000 : 0)`
    const child = spawn(
      process.execPath,
      ['--import', `data:text/javascript,${encodeURIComponent(clock)}`, BIN, 'ci', 'local'],
      { cwd: root, env: { ...env(), HOLD: '1' } },
    )
    let stdout = ''
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    const closed = new Promise<number | null>((resolve) => child.on('close', resolve))
    // The first step is running: its group is in the lock's record.
    await held()
    writeFileSync(jump, '')
    go()
    assert.equal(await closed, 1, stdout)
    assert.match(stdout, /after .*\(the run passed the lock's maximum hold time of 120 minutes — load /)
    assert.equal(readFileSync(join(root, '.git', 'runner.log'), 'utf8'), 'start\nend\n')
  })

  test('a holder killed while its step runs is waited for until the step ends', async () => {
    root = repo({ '.github/workflows/ci.yml': SLOW })
    const holder = spawn(process.execPath, [BIN, 'ci', 'local'], { cwd: root, env: { ...env(), HOLD: '1' } })
    // 'exit', not 'close': the orphaned step keeps the holder's output pipes open.
    const killed = new Promise((resolve) => holder.on('exit', resolve))
    await held()
    const { group } = JSON.parse(readFileSync(lock(), 'utf8'))
    holder.kill('SIGKILL')
    await killed
    const second = background('local')
    await until(() => /still is/.test(second.out.stderr))
    assert.match(
      second.out.stderr,
      new RegExp(`which is no longer running, but its step \\(process group ${group}\\) still is`),
    )
    assert.equal(readFileSync(join(root, '.git', 'runner.log'), 'utf8'), 'start\n')
    go()
    const b = await second.done
    assert.equal(b.status, 0, b.stdout + b.stderr)
    assert.equal(readFileSync(join(root, '.git', 'runner.log'), 'utf8'), 'start\nend\nstart\nend\n')
  })

  test('--no-lock is the one negated option', () => {
    root = repo({ '.github/workflows/ci.yml': SLOW })
    assert.equal(ci('local', '--no-list').status, 2)
    assert.equal(ci('local', '--no-strict').status, 2)
  })
})

describe('lntt ci local: the base', () => {
  const CANDIDATE = JSON.stringify({ delivery: { candidate: { prefix: 'candidate/' } } })
  let c: Clone

  // In a clone with a stale local main and candidate/13 open on GitHub (a gh on the PATH
  // that answers the open-candidate query, or fails it).
  function list(config: string, at: string, gh: 'answers' | 'fails', ...args: string[]) {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'lntt-ci-base-')))
    c = clone(root, { '.agents/config.jsonc': config, '.github/workflows/ci.yml': CI })
    c.git('switch', '-q', ...(at.startsWith('feat/') ? ['-c', at, 'origin/candidate/13'] : ['--detach', at]))
    if (at.startsWith('feat/')) c.git('commit', '-q', '--allow-empty', '-m', 'mine')
    const answer =
      gh === 'answers' ? `echo '[{"number":40,"headRefName":"candidate/13","body":""}]'` : 'echo offline >&2; exit 1'
    write(root, { 'bin/gh': `#!/bin/sh\ncase "$*" in *"pr list"*) ${answer};; esac\n` })
    chmodSync(join(root, 'bin/gh'), 0o755)
    return spawnSync(process.execPath, [BIN, 'ci', 'local', '--list', ...args], {
      cwd: c.repo,
      encoding: 'utf8',
      env: { ...env(), PATH: `${join(root, 'bin')}:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r' },
    })
  }

  test('a branch on the open candidate: a pull request into it, diffed from the fork point', () => {
    const out = list(CANDIDATE, 'feat/5/x', 'answers')
    assert.equal(out.status, 0, out.stderr)
    assert.match(out.stdout, /pull request feat\/5\/x → candidate\/13 @ \w+ \(diff against (\w+), 0 files changed\)/)
    assert.ok(out.stdout.includes(`diff against ${c.candidate}`), out.stdout)
  })
})
