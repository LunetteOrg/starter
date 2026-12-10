import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { memoryFileSystem } from '../../testing/file-system.ts'
import { CiFiles } from '../ports/ci-files.ts'
import { CiFilesDisk } from './ci-files-disk.ts'

describe('CiFilesDisk', () => {
  it.effect('reads files and directories, null for what is not there', () => {
    const fs = memoryFileSystem()
    return Effect.gen(function* () {
      yield* fs.put('/repo/.github/workflows/ci.yml', 'on: push')
      const files = yield* CiFiles
      assert.strictEqual(yield* files.read('/repo/.github/workflows/ci.yml'), 'on: push')
      assert.strictEqual(yield* files.read('/repo/missing'), null)
      assert.deepStrictEqual(yield* files.list('/repo/.github/workflows'), ['ci.yml'])
      assert.strictEqual(yield* files.list('/repo/nowhere'), null)
    }).pipe(Effect.provide(CiFilesDisk.pipe(Layer.provide(fs.layer))))
  })

  it.effect('a workflow parsed and converted; one that is not valid is a CiFailed naming the file', () =>
    Effect.gen(function* () {
      const files = yield* CiFiles
      const { template } = yield* files.workflow(
        'ci.yml',
        'on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n',
      )
      assert.deepStrictEqual(
        template.jobs.map((job) => job.id.value),
        ['a'],
      )
      const error = yield* Effect.flip(files.workflow('bad.yml', 'on: push\njobs:\n  a:\n    steps: 3\n'))
      assert.strictEqual(error._tag, 'CiFailed')
      assert.match(error.message, /^\.github\/workflows\/bad\.yml: /)
    }).pipe(Effect.provide(CiFilesDisk.pipe(Layer.provide(memoryFileSystem().layer)))),
  )
})
