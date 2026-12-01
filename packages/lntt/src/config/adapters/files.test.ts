// The config area's adapters on the machine's file system, in a temp dir: the file found from a
// subdirectory, a key set with the file's comments kept, the operator's global profile read.

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { FsLive } from '../../platform/fs.ts'
import { Git, GitError } from '../../platform/git.ts'
import { WorkingDir } from '../../ports/working-dir.ts'
import { OperatorProfile } from '../ports/operator-profile.ts'
import { ProjectConfig } from '../ports/project-config.ts'
import { ProjectConfigFiles } from './files.ts'
import { OperatorProfileFiles } from './operator-files.ts'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'lntt-config-')))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const project = join(dir, 'project')
const home = join(dir, 'home')
const file = join(project, '.agents', 'config.jsonc')
mkdirSync(join(project, '.agents'), { recursive: true })
mkdirSync(join(project, 'packages', 'deep'), { recursive: true })
mkdirSync(join(home, '.agents'), { recursive: true })
writeFileSync(file, '{\n  // where the project stands\n  "project": { "phase": "production" }\n}\n')
writeFileSync(join(home, '.agents', 'operator.yml'), 'handle: ada # me\n')

// Outside a repository: git has no common directory.
const outside = Git.memory({
  commonDir: Effect.fail(new GitError({ args: ['rev-parse'], output: 'not a git repository' })),
})
const layer = Layer.mergeAll(ProjectConfigFiles, OperatorProfileFiles(home)).pipe(
  Layer.provide(Layer.mergeAll(FsLive, outside)),
)

describe('the configuration on the machine', () => {
  it.effect('found from a subdirectory; set keeps the comments and the next command reads the new value', () =>
    Effect.gen(function* () {
      const config = yield* ProjectConfig
      assert.strictEqual((yield* config.locate).path, file)
      assert.deepStrictEqual((yield* config.data).project, { phase: 'production' }, 'read before the set')
      yield* config.set('project.phase', 'development')
      assert.match(readFileSync(file, 'utf8'), /\/\/ where the project stands/)
      assert.deepStrictEqual((yield* config.data).project, { phase: 'development' })
    }).pipe(Effect.provideService(WorkingDir, join(project, 'packages', 'deep')), Effect.provide(layer)),
  )

  it.effect("the operator's global profile, outside a repository", () =>
    Effect.gen(function* () {
      const { profile, sources } = yield* (yield* OperatorProfile).read
      assert.deepStrictEqual([profile.handle, sources], ['ada', [join(home, '.agents', 'operator.yml')]])
    }).pipe(Effect.provide(layer)),
  )
})
