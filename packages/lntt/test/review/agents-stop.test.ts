import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, test } from 'node:test'
import { BIN, bin, git, lntt, log, repo } from './harness.ts'

describe('the agents of a round, stopped by a signal or a timeout', () => {
  test('an agent that ignores SIGTERM is killed', { timeout: 30000 }, () => {
    writeFileSync(
      join(repo, '.agents/config.jsonc'),
      JSON.stringify({
        delivery: {
          review: {
            reviewers: {
              decisions: { with: [] },
              tests: { with: [] },
              code: {
                with: [
                  { kind: 'claude', model: 'sonnet' },
                  { kind: 'claude', model: 'opus', optional: true },
                ],
              },
            },
            verify: false,
            optionalGraceMinutes: 0,
          },
        },
      }),
    )
    git('commit', '-qam', 'stubborn optional')
    const pids = join(repo, '.pids')
    writeFileSync(pids, '')
    // The required agent answers only once the optional one has started and named its pid:
    // otherwise a fast machine stops the optional one before it starts.
    const r = lntt(['--base', 'main'], { FAKE_IGNORE_TERM_opus: '1', FAKE_PIDS: pids, FAKE_WAIT_FILE_sonnet: pids })
    assert.equal(r.code, 0, r.err)
    const pid = Number(readFileSync(pids, 'utf8').trim())
    assert.ok(pid > 0)
    // The exit handler's SIGKILL is sent as lntt review exits; the kernel takes the process
    // away a moment later.
    const until = Date.now() + 3000
    while (Date.now() < until) {
      try {
        process.kill(pid, 0)
      } catch {
        break
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
    }
    assert.throws(() => process.kill(pid, 0), 'the stubborn agent is gone')
  })

  test('Ctrl-C gives the agents SIGTERM before anything harder', { timeout: 30000 }, async () => {
    writeFileSync(
      join(repo, '.agents/config.jsonc'),
      JSON.stringify({
        delivery: {
          review: {
            reviewers: {
              decisions: { with: [] },
              tests: { with: [] },
              code: { with: [{ kind: 'claude', model: 'sonnet' }] },
            },
            verify: false,
          },
        },
      }),
    )
    git('commit', '-qam', 'one reviewer')
    const pids = join(repo, '.pids')
    writeFileSync(pids, '')
    const child = spawn(process.execPath, [BIN, 'review', '--base', 'main'], {
      cwd: repo,
      env: {
        HOME: repo,
        PATH: [bin, dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
        FAKE_LOG: log,
        FAKE_LOG_TERM_sonnet: '1',
        FAKE_PIDS: pids,
      },
      stdio: 'ignore',
    })
    const until = Date.now() + 10_000
    while (!readFileSync(pids, 'utf8').includes('started') && Date.now() < until)
      await new Promise((r) => setTimeout(r, 50))
    child.kill('SIGINT')
    await new Promise((r) => child.on('exit', r))
    assert.match(readFileSync(pids, 'utf8'), /TERM/)
  })

  // An interrupted round releases its agents (SIGTERM to each group) and exits 130 through
  // leave, whichever the signal (docs/adr/effect-in-lntt.md): not by the signal, not 0, and the
  // worktree's lock goes with it.
  for (const [signal, code] of [
    ['SIGINT', 130],
    ['SIGTERM', 130],
  ] as const) {
    test(`${signal} stops the round: exit ${code}, the agent gets SIGTERM, the lock is released`, {
      timeout: 30000,
    }, async () => {
      writeFileSync(
        join(repo, '.agents/config.jsonc'),
        JSON.stringify({
          delivery: {
            review: {
              reviewers: {
                decisions: { with: [] },
                tests: { with: [] },
                code: { with: [{ kind: 'claude', model: 'sonnet' }] },
              },
              verify: false,
            },
          },
        }),
      )
      git('commit', '-qam', 'one reviewer')
      const pids = join(repo, '.pids')
      writeFileSync(pids, '')
      const lock = join(repo, '.git/lntt-review.lock')
      const child = spawn(process.execPath, [BIN, 'review', '--base', 'main'], {
        cwd: repo,
        env: {
          HOME: repo,
          PATH: [bin, dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
          FAKE_LOG: log,
          FAKE_LOG_TERM_sonnet: '1',
          FAKE_PIDS: pids,
        },
        stdio: 'ignore',
      })
      const ended = new Promise<[number | null, NodeJS.Signals | null]>((r) =>
        child.on('exit', (status, by) => r([status, by])),
      )
      try {
        const until = Date.now() + 10_000
        while (!readFileSync(pids, 'utf8').includes('started') && Date.now() < until)
          await new Promise((r) => setTimeout(r, 50))
        assert.match(readFileSync(pids, 'utf8'), /started/, 'the agent started')
        assert.ok(existsSync(lock), 'the round holds the lock while its agent runs')
        child.kill(signal)
        assert.deepEqual(await ended, [code, null], `exit ${code}, not by the signal and not 0`)
        assert.match(readFileSync(pids, 'utf8'), /TERM/, 'the running agent got SIGTERM')
        assert.equal(existsSync(lock), false, 'the lock is released')
      } finally {
        child.kill('SIGKILL')
      }
    })
  }

  test('Ctrl-C does not wait for an agent that ignores SIGTERM past five seconds: exit 130, the agent killed', {
    timeout: 30000,
  }, async () => {
    writeFileSync(
      join(repo, '.agents/config.jsonc'),
      JSON.stringify({
        delivery: {
          review: {
            reviewers: {
              decisions: { with: [] },
              tests: { with: [] },
              code: { with: [{ kind: 'claude', model: 'sonnet' }] },
            },
            verify: false,
          },
        },
      }),
    )
    git('commit', '-qam', 'one reviewer')
    const pids = join(repo, '.pids')
    writeFileSync(pids, '')
    const child = spawn(process.execPath, [BIN, 'review', '--base', 'main'], {
      cwd: repo,
      env: {
        HOME: repo,
        PATH: [bin, dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
        FAKE_LOG: log,
        FAKE_IGNORE_TERM_sonnet: '1',
        FAKE_PIDS: pids,
      },
      stdio: 'ignore',
    })
    const ended = new Promise<number | null>((r) => child.on('exit', (status) => r(status)))
    try {
      const until = Date.now() + 10_000
      while (readFileSync(pids, 'utf8').trim() === '' && Date.now() < until) await new Promise((r) => setTimeout(r, 50))
      const pid = Number(readFileSync(pids, 'utf8').trim())
      assert.ok(pid > 0, 'the agent started')
      const sent = Date.now()
      child.kill('SIGINT')
      assert.equal(await ended, 130)
      assert.ok(Date.now() - sent >= 4_500, 'the agent had its five seconds before the exit')
      await new Promise((r) => setTimeout(r, 300))
      assert.throws(() => process.kill(pid, 0), 'the agent that ignored SIGTERM is gone')
    } finally {
      child.kill('SIGKILL')
    }
  })
})

// The 5-second SIGKILL timer of `terminate` is the only thing that can kill the stubborn
// agent while the round is open: the exit handler kills what is left only when lntt
// review exits, and a verifier holds the round open past the timer.
describe('an agent that ignores SIGTERM, while the round goes on', () => {
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  test('is alive until the timer, and gone after it', { timeout: 60000 }, async () => {
    writeFileSync(
      join(repo, '.agents/config.jsonc'),
      JSON.stringify({
        delivery: {
          review: {
            reviewers: {
              decisions: { with: [] },
              tests: { with: [] },
              code: {
                with: [
                  { kind: 'claude', model: 'sonnet' },
                  { kind: 'claude', model: 'opus', optional: true },
                ],
              },
            },
            verify: { with: [{ kind: 'claude', model: 'haiku' }] },
            optionalGraceMinutes: 0,
          },
        },
      }),
    )
    git('commit', '-qam', 'stubborn optional, slow verifier')
    const pids = join(repo, '.pids')
    const release = join(bin, 'release')
    writeFileSync(pids, '')
    // The required reviewer answers once the optional one has named its pid, and the
    // grace (0) stops it at once; the verifier then holds the round open until released.
    const child = spawn(process.execPath, [BIN, 'review', '--base', 'main'], {
      cwd: repo,
      env: {
        HOME: repo,
        PATH: [bin, dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
        FAKE_LOG: log,
        FAKE_IGNORE_TERM_opus: '1',
        FAKE_PIDS: pids,
        FAKE_WAIT_FILE_sonnet: pids,
        FAKE_WAIT_FILE_haiku: release,
        FAKE_REVIEW: '- [blocker] a.ts:1 — wrong — fix',
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    let err = ''
    child.stderr.on('data', (d) => {
      err += d
    })
    const exited = new Promise((resolve) => child.on('exit', resolve))
    try {
      const until = Date.now() + 10_000
      while (!readFileSync(pids, 'utf8').trim() && Date.now() < until) await sleep(50)
      const pid = Number(readFileSync(pids, 'utf8').trim())
      assert.ok(pid > 0, `the stubborn agent named its pid: ${err}`)
      // SIGTERM follows the pid being named (the required reviewer answers after it), so
      // the timer's 5 seconds start no earlier than the file's last write.
      const stopped = statSync(pids).mtimeMs
      await sleep(Math.max(0, stopped + 2000 - Date.now()))
      assert.ok(alive(pid), 'SIGTERM did not stop it, and the timer has not fired yet')
      while (alive(pid) && Date.now() < stopped + 8000) await sleep(100)
      assert.ok(!alive(pid), 'the timer killed it while the round was still open')
      assert.ok(Date.now() - stopped >= 5000, 'not before the 5 seconds')
    } finally {
      writeFileSync(release, 'go\n')
      await exited
    }
  })
})

// lntt review signalled the agent's group: the SIGKILL that follows goes to the group
// whatever the leader did, so a child that ignored SIGTERM does not outlive it. A verifier
// holds the round open, so only the timer can be what kills the child.
describe('a child of an agent that exited on SIGTERM', () => {
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  test('is killed with its group, though the leader is gone', { timeout: 60000 }, async () => {
    writeFileSync(
      join(repo, '.agents/config.jsonc'),
      JSON.stringify({
        delivery: {
          review: {
            reviewers: {
              decisions: { with: [] },
              tests: { with: [] },
              code: {
                with: [
                  { kind: 'claude', model: 'sonnet' },
                  { kind: 'claude', model: 'opus', optional: true },
                ],
              },
            },
            verify: { with: [{ kind: 'claude', model: 'haiku' }] },
            optionalGraceMinutes: 0,
          },
        },
      }),
    )
    git('commit', '-qam', 'orphan child, slow verifier')
    const pids = join(repo, '.pids')
    const childPids = join(repo, '.caffeinate')
    const release = join(bin, 'release')
    writeFileSync(pids, '')
    writeFileSync(childPids, '')
    const lntt = spawn(process.execPath, [BIN, 'review', '--base', 'main'], {
      cwd: repo,
      env: {
        HOME: repo,
        PATH: [bin, dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
        FAKE_LOG: log,
        FAKE_ORPHAN_opus: '1',
        FAKE_PIDS: pids,
        FAKE_CHILD_PIDS: childPids,
        FAKE_WAIT_FILE_sonnet: pids,
        FAKE_WAIT_FILE_haiku: release,
        FAKE_REVIEW: '- [blocker] a.ts:1 — wrong — fix',
      },
      stdio: ['ignore', 'ignore', 'ignore'],
    })
    const exited = new Promise((resolve) => lntt.on('exit', resolve))
    let child = 0
    try {
      const until = Date.now() + 10_000
      while (!readFileSync(pids, 'utf8').trim() && Date.now() < until) await sleep(50)
      child = Number(readFileSync(childPids, 'utf8').trim())
      assert.ok(child > 0, 'the child named its pid')
      const stopped = statSync(pids).mtimeMs
      while (alive(child) && Date.now() < stopped + 8000) await sleep(100)
      assert.ok(!alive(child), 'the child that ignored SIGTERM is gone while the round is still open')
    } finally {
      writeFileSync(release, 'go\n')
      await exited
      if (child > 0) {
        try {
          process.kill(child, 'SIGKILL')
        } catch {}
      }
    }
  })
})
