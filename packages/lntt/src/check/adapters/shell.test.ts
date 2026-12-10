// runShell against real processes, in a temp dir: the exit code as the shell gives it, a command
// stopped past its timeout, and a folder that is not there.

import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, assert, describe, it } from '@effect/vitest'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import { SpawnerLive } from '../../platform/process.ts'
import { runShell } from './shell.ts'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'lntt-run-shell-')))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('a test command on the machine', () => {
  it.effect('runs in its folder, in the environment of the tests, and gives its exit code and its output', () =>
    Effect.gen(function* () {
      const env = { ...process.env, LNTT_PROBE: 'kept', NODE_TEST_CONTEXT: 'child-v8' }
      const run = yield* runShell(
        'pwd; printf "%s|%s|%s\\n" "$LNTT_PROBE" "$NODE_TEST_CONTEXT" "$NO_COLOR" >&2; exit 3',
        dir,
        Duration.seconds(10),
        env,
      )
      assert.deepStrictEqual(run, { code: 3, output: `${dir}\nkept||1\n`, timedOut: false })
    }).pipe(Effect.provide(SpawnerLive)),
  )

  // live: the timeout is the real clock's, not the TestClock of it.effect.
  it.live('past its timeout it is stopped: no code, timed out', () =>
    Effect.gen(function* () {
      const started = Date.now()
      const pidfile = join(dir, 'sleep.pid')
      // The shell stays, and the sleep is its child: the group is stopped, not one pid.
      const run = yield* runShell(`sleep 30 & echo $! > '${pidfile}'; wait`, dir, Duration.millis(300), process.env)
      assert.deepStrictEqual(run, { code: null, output: '', timedOut: true })
      assert.isBelow(Date.now() - started, 10_000)
      const sleep = Number(readFileSync(pidfile, 'utf8').trim())
      const alive = () => {
        try {
          process.kill(sleep, 0)
          return true
        } catch {
          return false
        }
      }
      // Polled up to a deadline: on a loaded machine the stopped child is reaped late.
      for (let i = 0; i < 100 && alive(); i++) yield* Effect.sleep(Duration.millis(50))
      assert.isFalse(alive(), 'the child of the shell is stopped too')
    }).pipe(Effect.provide(SpawnerLive)),
  )

  it.effect('a folder that is not there is a command that did not pass, never a pass', () =>
    Effect.gen(function* () {
      const run = yield* runShell('exit 0', join(dir, 'gone'), Duration.seconds(10), process.env)
      assert.strictEqual(run.code, 127)
      assert.strictEqual(run.timedOut, false)
    }).pipe(Effect.provide(SpawnerLive)),
  )
})
