// runShell against real processes, in a temp dir: the exit code as the shell gives it, a command
// stopped past its timeout, and a folder that is not there.

import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, assert, describe, it } from '@effect/vitest'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import { SpawnerLive } from '../platform/process.ts'
import { runShell } from './scratch.ts'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'lntt-run-shell-')))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('a test command on the machine', () => {
  it.effect('runs in its folder and gives its exit code and its output', () =>
    Effect.gen(function* () {
      const run = yield* runShell('pwd; echo out >&2; exit 3', dir, Duration.seconds(10), process.env)
      assert.deepStrictEqual(run, { code: 3, output: `${dir}\nout\n`, timedOut: false })
    }).pipe(Effect.provide(SpawnerLive)),
  )

  // live: the timeout is the real clock's, not the TestClock of it.effect.
  it.live('past its timeout it is stopped: no code, timed out', () =>
    Effect.gen(function* () {
      const started = Date.now()
      const run = yield* runShell('sleep 30', dir, Duration.millis(300), process.env)
      assert.deepStrictEqual(run, { code: null, output: '', timedOut: true })
      assert.isBelow(Date.now() - started, 10_000)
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
