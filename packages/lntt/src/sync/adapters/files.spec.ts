import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { PackageDir } from '../../ports/package-dir.ts'
import { memoryFileSystem } from '../../testing/file-system.ts'
import { ProjectFiles } from '../ports/project-files.ts'
import { Shipped } from '../ports/shipped.ts'
import { ProjectFilesFs, ShippedFiles } from './files.ts'

const run = <A, E>(effect: Effect.Effect<A, E, Shipped | ProjectFiles>) => {
  const memory = memoryFileSystem({ dirs: ['/project', '/lntt'] })
  const machine = Layer.mergeAll(memory.layer, Path.layer)
  return effect.pipe(
    Effect.provide(Layer.mergeAll(ShippedFiles, ProjectFilesFs).pipe(Layer.provide(machine))),
    Effect.provideService(PackageDir, '/lntt'),
  )
}

describe('ShippedFiles', () => {
  it.effect('a package with no skills/ or agents/ fails as SyncFailed, its message after `error: `', () =>
    run(
      Effect.gen(function* () {
        const shipped = yield* Shipped
        const skills = yield* Effect.flip(shipped.skills)
        assert.strictEqual(skills._tag, 'SyncFailed')
        assert.match(skills.message, /^error: /)
        assert.match((yield* Effect.flip(shipped.agentsBlock)).message, /^error: /)
      }),
    ),
  )
})

describe('ProjectFilesFs', () => {
  it.effect('a file written makes its folder; read gives it back, null for no file, none for no folder', () =>
    run(
      Effect.gen(function* () {
        const files = yield* ProjectFiles
        yield* files.write('/project', '.claude/settings.json', '{}\n')
        assert.strictEqual(yield* files.read('/project', '.claude/settings.json'), '{}\n')
        assert.isNull(yield* files.read('/project', '.claude'), 'a folder is no file')
        assert.isNull(yield* files.read('/project', 'AGENTS.md'))
        assert.deepStrictEqual(yield* files.names('/project', '.github/workflows'), [])
      }),
    ),
  )

  it.effect('a folder made to hold one file loses the rest; a file in a folder’s place holds itself', () =>
    run(
      Effect.gen(function* () {
        const files = yield* ProjectFiles
        yield* files.write('/project', 'skills/a/notes.md', 'x\n')
        yield* files.holdOnly('/project', 'skills/a', 'SKILL.md', 'stub\n')
        assert.deepStrictEqual(yield* files.folder('/project', 'skills/a'), { names: ['SKILL.md'], skill: 'stub\n' })
        yield* files.write('/project', 'skills/b', 'a file\n')
        assert.deepStrictEqual(yield* files.folder('/project', 'skills/b'), { names: ['b'], skill: null })
        yield* files.remove('/project', 'skills/a')
        assert.isNull(yield* files.folder('/project', 'skills/a'))
      }),
    ),
  )
})
