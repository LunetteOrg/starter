import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, test } from 'node:test'
import { ageLock, BIN, bin, lntt, log, reading, repo } from './harness.ts'

describe('one round at a time in a worktree', () => {
  test('one round at a time in a worktree: a second is refused while the first runs', () => {
    const lock = join(repo, '.git/lntt-review.lock')
    writeFileSync(lock, `${process.pid} lntt review`)
    const r = lntt(['--base', 'main'])
    assert.equal(r.code, 1)
    assert.match(r.err, /lntt review is already running in this worktree \(pid \d+\)/)
    writeFileSync(lock, '999999 lntt review')
    ageLock(lock)
    assert.equal(lntt(['--base', 'main']).code, 0, 'a lock left by a process that is gone is taken over')
    assert.equal(existsSync(lock), false, 'the lock goes with the round')
  })

  test('the lock is taken atomically: of two rounds started together, one runs and one is refused', {
    timeout: 30000,
  }, async () => {
    const run = () =>
      new Promise<number>((resolve) => {
        const child = spawn(process.execPath, [BIN, 'review', '--base', 'main'], {
          cwd: repo,
          // Each round lasts two seconds: the three overlap, whatever the machine's speed.
          env: {
            HOME: repo,
            PATH: [bin, dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
            FAKE_LOG: log,
            FAKE_DELAY_MS: '2000',
          },
          stdio: ['ignore', 'ignore', 'pipe'],
        })
        let err = ''
        child.stderr.on('data', (d) => {
          err += d
        })
        child.on('exit', () => resolve(/already running/.test(err) ? 1 : 0))
      })
    const refused = (await Promise.all([run(), run(), run()])).reduce((a, b) => a + b, 0)
    assert.equal(refused, 2)
  })

  test('a lock file with no valid pid is taken over; a reply with an unknown finding says so first', () => {
    writeFileSync(join(repo, '.git/lntt-review.lock'), 'garbage')
    assert.equal(lntt(['--base', 'main']).code, 0)
    writeFileSync(join(repo, '.git/lntt-review.lock'), String(process.pid))
    assert.match(lntt(['reply', 'f99', 'x']).err, /no open finding f99/)
  })
})

// The lock keeps a second round or reply from overwriting the state and the progress of
// the first (lockWorktree in src/worktree/app/lock.ts, and the `own` guard of main).
describe('the lock of a worktree, held by a live process', () => {
  const lock = () => join(repo, '.git/lntt-review.lock')
  const progress = () => join(repo, '.git/lntt-review.progress')

  test('a reply takes it: refused while a round holds it, and the lock goes with the reply', () => {
    const r = lntt(['--base', 'main'], { FAKE_REVIEW: '- [warning] a.ts:1 — w — a' })
    assert.equal(reading().findings[0].id, 'f1', r.err)
    writeFileSync(lock(), `${process.pid} lntt review`)
    const refused = lntt(['reply', 'f1', 'no'])
    assert.equal(refused.code, 1)
    assert.match(refused.err, /lntt review is already running in this worktree \(pid \d+\)/)
    assert.equal(readFileSync(lock(), 'utf8'), `${process.pid} lntt review`, 'the holder keeps its lock')
    rmSync(lock())
    lntt(['reply', 'f1', 'no'])
    assert.equal(existsSync(lock()), false, 'the lock goes with the reply')
  })

  test('a round is refused while lntt review reply holds it, naming the command and its pid', () => {
    const reply = spawn('sleep', ['30'], { stdio: 'ignore' })
    try {
      writeFileSync(lock(), `${reply.pid} lntt review reply`)
      const r = lntt(['--base', 'main'])
      assert.equal(r.code, 1)
      assert.match(
        r.err,
        new RegExp(
          `^lntt review: error: lntt review reply is already running in this worktree \\(pid ${reply.pid}\\)$`,
          'm',
        ),
      )
      assert.equal(readFileSync(lock(), 'utf8'), `${reply.pid} lntt review reply`, 'the reply keeps its lock')
    } finally {
      reply.kill('SIGKILL')
    }
  })

  test('--plan does not take it: it prints the plan, and the holder keeps its lock and progress', () => {
    lntt(['--base', 'main'])
    const before = readFileSync(progress(), 'utf8')
    writeFileSync(lock(), `${process.pid} lntt review`)
    const r = lntt(['--plan', '--base', 'main'])
    assert.equal(r.code, 0, r.err)
    assert.match(r.err, /round \d+, /)
    assert.equal(readFileSync(lock(), 'utf8'), `${process.pid} lntt review`)
    assert.equal(readFileSync(progress(), 'utf8'), before)
  })
})
