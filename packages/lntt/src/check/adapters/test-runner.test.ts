// TestRunnerWorktree against a real git and real processes, in a temp dir: the copy holds the
// uncommitted work and is gone with its scope, and what each run leaves is read as its coverage.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as NodePath from '@effect/platform-node-shared/NodePath'
import { afterAll, assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { FsLive } from '../../platform/fs.ts'
import { GitLive } from '../../platform/git.ts'
import { SpawnerLive } from '../../platform/process.ts'
import type { Level } from '../domain/test-files.ts'
import { TestRunner } from '../ports/test-runner.ts'
import { TestRunnerWorktree } from './test-runner.ts'

const top = realpathSync(mkdtempSync(join(tmpdir(), 'lntt-test-runner-')))
afterAll(() => rmSync(top, { recursive: true, force: true }))

const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
} as NodeJS.ProcessEnv
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: top, env, encoding: 'utf8' })

mkdirSync(join(top, 'src'))
writeFileSync(join(top, 'src/a.ts'), 'committed\n')
git('init', '-q', '-b', 'main')
git('add', '.')
git('commit', '-q', '-m', 'base')
writeFileSync(join(top, 'src/a.ts'), 'edited\n')

const layer = TestRunnerWorktree(env).pipe(
  Layer.provide(Layer.mergeAll(GitLive.pipe(Layer.provide(SpawnerLive)), FsLive, SpawnerLive, NodePath.layer)),
)

const REPORT = `printf 'SF:src/a.ts\\nDA:1,1\\nDA:2,0\\nend_of_record\\n' > {out}/lcov.info`
const level = (coverage: string | null, timeoutSeconds = 20) =>
  ({ name: 'unit', files: ['test/*.test.ts'], run: 'true', cwd: '.', coverage, timeoutSeconds }) as unknown as Level

describe('TestRunnerWorktree', () => {
  // live: the timeout is the real clock's, not the TestClock of it.effect.
  it.live('a run gives the lines of its report, its limit when it timed out, or nothing', () =>
    Effect.gen(function* () {
      let root = ''
      yield* Effect.scoped(
        Effect.gen(function* () {
          const copy = yield* (yield* TestRunner).copy(top)
          root = copy.root
          assert.notStrictEqual(root, top)
          const ran = yield* copy.coverage(level(`grep -q edited src/a.ts && ${REPORT}`), 'test/a.test.ts')
          assert.deepStrictEqual(ran, new Map([[join(root, 'src/a.ts'), new Set([1])]]))
          // The report a timed-out run leaves may be cut: it is not read.
          assert.deepStrictEqual(yield* copy.coverage(level(`${REPORT}; sleep 30`, 1), 'test/a.test.ts'), {
            timedOutAfter: 1,
          })
          assert.strictEqual(yield* copy.coverage(level('true'), 'test/a.test.ts'), null)
          assert.strictEqual(yield* copy.coverage(level(null), 'test/a.test.ts'), null)
        }),
      )
      assert.isFalse(existsSync(root), 'the copy is removed when its scope closes')
      assert.strictEqual(git('worktree', 'list', '--porcelain').match(/^worktree /gm)?.length, 1)
    }).pipe(Effect.provide(layer)),
  )
})
