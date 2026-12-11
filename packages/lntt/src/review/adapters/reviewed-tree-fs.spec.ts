import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { Git } from '../../platform/git.ts'
import { memoryFileSystem } from '../../testing/file-system.ts'
import { ReviewedTree } from '../ports/reviewed-tree.ts'
import { ReviewedTreeFs } from './reviewed-tree-fs.ts'

describe('the working tree the reviewers read', () => {
  it.effect("a brief by its path, and a finding's line; what is no file of the tree is missing", () => {
    const fs = memoryFileSystem({ dirs: ['/repo/docs'] })
    const git = Git.memory({ root: Effect.succeed('/repo') })
    return Effect.gen(function* () {
      yield* fs.put('/repo/docs/story.md', 'Tell the story.')
      yield* fs.put('/repo/a.ts', 'export const a = 2\n')
      yield* fs.put('/out.ts', 'secret')
      const tree = yield* ReviewedTree
      assert.strictEqual(yield* tree.brief('docs/story.md'), 'Tell the story.')
      assert.strictEqual((yield* Effect.flip(tree.brief('docs/none.md')))._tag, 'TreeUnread')
      assert.deepStrictEqual(yield* tree.cite('a.ts', 1), { text: 'export const a = 2' })
      assert.deepStrictEqual(yield* tree.cite('a.ts', null), { text: null })
      assert.deepStrictEqual(yield* tree.cite('a.ts', 9), { missing: 'no line 9: the file has 1 line', what: 'line' })
      for (const path of ['none.ts', 'docs', 'a.ts/x.ts', '../out.ts'])
        assert.deepStrictEqual(yield* tree.cite(path, 1), { missing: 'no such file', what: 'file' }, path)
    }).pipe(Effect.provide(ReviewedTreeFs.pipe(Layer.provide(Layer.mergeAll(fs.layer, git, Path.layer)))))
  })
})
