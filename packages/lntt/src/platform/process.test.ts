// platform/process.ts against real processes, in a temp dir: the WorkingDir is where they start,
// and what `run` and `which` read is what the shell gives.

import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { WorkingDir } from '../ports/working-dir.ts'
import { run, SpawnerLive, which } from './process.ts'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'lntt-process-')))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('processes on the machine', () => {
  it.effect('a command runs in the WorkingDir, with its input, its environment and its exit code', () =>
    Effect.gen(function* () {
      const here = yield* run('sh', ['-c', 'pwd; cat; printf "%s" "$LNTT_PROBE" >&2; exit 4'], {
        input: 'typed',
        env: { LNTT_PROBE: 'set' },
      }).pipe(Effect.provideService(WorkingDir, dir))
      assert.deepStrictEqual(here, { out: `${dir}\ntyped`, err: 'set', code: 4 })
    }).pipe(Effect.provide(SpawnerLive)),
  )

  it.effect('which finds sh, and not a command nobody installed', () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* which('sh'), true)
      assert.strictEqual(yield* which('lntt-no-such-command'), false)
    }).pipe(Effect.provide(SpawnerLive)),
  )
})
