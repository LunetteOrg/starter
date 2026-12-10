import { assert, describe, it } from '@effect/vitest'
import { BINARY, memoryTree, READ_LIMIT } from './tree.ts'

describe('a tree of the project', () => {
  it('a tree from texts, for a spec: its files sorted, their sizes in bytes', () => {
    const tree = memoryTree('/r', { 'b.md': 'é', 'a.md': '' })
    assert.deepStrictEqual(tree.files, ['a.md', 'b.md'])
    assert.strictEqual(tree.size('b.md'), 2)
    assert.ok(tree.isFile('a.md'))
    assert.ok(!tree.isFile('c.md'))
  })

  it('the limit is 16 MiB, and a binary file is known by its extension, whatever its case', () => {
    assert.strictEqual(READ_LIMIT, 16 * 1024 * 1024)
    for (const binary of ['a.png', 'b.JPG', 'c.woff2', 'd.node', 'e.dylib', 'f.class', 'g.pdf', 'h.wasm'])
      assert.ok(BINARY.test(binary), binary)
    for (const text of ['a.md', 'b.ts', 'c.json', 'pnpm-lock.yaml', 'png.md']) assert.ok(!BINARY.test(text), text)
  })
})
