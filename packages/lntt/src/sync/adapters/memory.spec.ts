import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { ProjectFiles } from '../ports/project-files.ts'
import { Shipped } from '../ports/shipped.ts'
import { ProjectFilesMemory, ShippedMemory } from './memory.ts'

describe('ShippedMemory', () => {
  it.effect('the skills sorted, each with its folder and text; a missing one, or no block source, fails', () =>
    Effect.gen(function* () {
      const shipped = yield* Shipped
      assert.deepStrictEqual(yield* shipped.skills, ['a', 'b'])
      assert.deepStrictEqual(yield* shipped.skill('a'), { folder: '/lntt/skills/a', text: 'A\n' })
      assert.strictEqual((yield* Effect.flip(shipped.skill('c')))._tag, 'SyncFailed')
      assert.strictEqual((yield* Effect.flip(shipped.agentsBlock))._tag, 'SyncFailed')
    }).pipe(
      Effect.provide(
        ShippedMemory({
          skills: { b: { folder: '/lntt/skills/b', text: 'B\n' }, a: { folder: '/lntt/skills/a', text: 'A\n' } },
          agentsBlock: null,
        }),
      ),
    ),
  )
})

describe('ProjectFilesMemory', () => {
  it.effect('a folder is what its files share; holdOnly leaves it one file; a file in its place holds itself', () => {
    const files = new Map([
      ['skills/a/notes.md', 'x\n'],
      ['skills/a/refs/r.md', 'r\n'],
      ['skills/b', 'a file\n'],
    ])
    return Effect.gen(function* () {
      const project = yield* ProjectFiles
      assert.deepStrictEqual(yield* project.names('/p', 'skills'), ['a', 'b'])
      assert.deepStrictEqual(yield* project.folder('/p', 'skills/a'), { names: ['notes.md', 'refs'], skill: null })
      assert.deepStrictEqual(yield* project.folder('/p', 'skills/b'), { names: ['b'], skill: null })
      assert.isNull(yield* project.folder('/p', 'skills/c'))
      assert.deepStrictEqual(yield* project.names('/p', 'skills/c'), [])
      yield* project.write('/p', 'skills/d/SKILL.md', 'D\n')
      assert.deepStrictEqual(yield* project.folder('/p', 'skills/d'), { names: ['SKILL.md'], skill: 'D\n' })
      yield* project.remove('/p', 'skills/d')
      yield* project.holdOnly('/p', 'skills/a', 'SKILL.md', 'stub\n')
      assert.deepStrictEqual([...files.keys()].sort(), ['skills/a/SKILL.md', 'skills/b'])
      yield* project.remove('/p', 'skills/a')
      yield* project.write('/p', 'AGENTS.md', 'x\n')
      assert.deepStrictEqual([...files.keys()].sort(), ['AGENTS.md', 'skills/b'])
      assert.strictEqual(yield* project.read('/p', 'AGENTS.md'), 'x\n')
      assert.isNull(yield* project.read('/p', 'nope'))
    }).pipe(Effect.provide(Layer.mergeAll(ProjectFilesMemory(files))))
  })
})
