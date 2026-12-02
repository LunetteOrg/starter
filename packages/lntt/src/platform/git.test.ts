// platform/git.ts against a real git, in a temp dir: a path .gitattributes marks
// linguist-vendored is not the project's, and the operations that read the project's changes and
// files leave it out (docs/adr/review-agents.md, the vendored paths); a project that marks nothing
// keeps every path.

import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { WorkingDir } from '../ports/working-dir.ts'
import { Git, GitLive } from './git.ts'
import { SpawnerLive } from './process.ts'

const top = realpathSync(mkdtempSync(join(tmpdir(), 'lntt-git-')))
afterAll(() => rmSync(top, { recursive: true, force: true }))

// git with no configuration of the machine's (no signing, no hooks, no global or system file) and
// none of the variables that would point it at another repository: the setup of a fixture.
const isolated = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
) as NodeJS.ProcessEnv
const env = { ...isolated, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
const setup = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, env })

// A base commit, then one that changes a file of the project and one under repos/; and a new file
// in each, not yet added. With `marked`, .gitattributes marks repos/ vendored.
function repository(name: string, marked: boolean) {
  const dir = join(top, name)
  const write = (path: string, text: string) => {
    mkdirSync(join(dir, path, '..'), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  mkdirSync(dir)
  setup(dir, 'init', '-q', '-b', 'main')
  if (marked) write('.gitattributes', 'repos/** linguist-vendored\n')
  write('src/a.ts', 'one\n')
  write('repos/lib/b.ts', 'one\n')
  setup(dir, 'add', '.')
  setup(dir, 'commit', '-q', '-m', 'base')
  write('src/a.ts', 'two\n')
  write('repos/lib/b.ts', 'two\n')
  setup(dir, 'add', '.')
  setup(dir, 'commit', '-q', '-m', 'change')
  write('src/new.ts', 'new\n')
  write('repos/lib/new.ts', 'new\n')
  return { dir, layer: Layer.mergeAll(GitLive.pipe(Layer.provide(SpawnerLive)), Layer.succeed(WorkingDir)(dir)) }
}

const marked = repository('marked', true)
const plain = repository('plain', false)

describe('Git on a repository with a vendored folder', () => {
  it.effect('the changes of a range leave the vendored paths out', () =>
    Effect.gen(function* () {
      const git = yield* Git
      assert.deepStrictEqual(yield* git.changed('HEAD~1..HEAD'), ['src/a.ts'])
      assert.strictEqual(yield* git.nameStatus(marked.dir, 'HEAD~1...HEAD'), 'M\tsrc/a.ts')
      for (const text of [
        yield* git.diff('HEAD~1..HEAD'),
        yield* git.written('HEAD~1..HEAD'),
        yield* git.addedFrom(marked.dir, 'HEAD~1'),
      ]) {
        assert.include(text, 'src/a.ts')
        assert.notInclude(text, 'repos/')
      }
    }).pipe(Effect.provide(marked.layer)),
  )

  it.effect('the files of the project leave the vendored paths out, tracked or new', () =>
    Effect.gen(function* () {
      const git = yield* Git
      assert.deepStrictEqual((yield* git.listFiles(marked.dir)).sort(), ['.gitattributes', 'src/a.ts', 'src/new.ts'])
      assert.deepStrictEqual(yield* git.listFiles(marked.dir, { others: true }), ['src/new.ts'])
    }).pipe(Effect.provide(marked.layer)),
  )

  it.effect('what lntt check reads from a folder below the top stays in that folder', () =>
    Effect.gen(function* () {
      const git = yield* Git
      const src = join(marked.dir, 'src')
      assert.deepStrictEqual((yield* git.listFiles(src)).sort(), ['a.ts', 'new.ts'])
      assert.strictEqual(yield* git.nameStatus(src, 'HEAD~1...HEAD'), 'M\tsrc/a.ts')
      const added = yield* git.addedFrom(src, 'HEAD~1')
      assert.include(added, '+++ b/a.ts')
      assert.notInclude(added, 'src/')
    }).pipe(Effect.provide(marked.layer)),
  )

  it.effect('a range read from a folder below the top still reads the whole project, less the vendored paths', () =>
    Effect.gen(function* () {
      const git = yield* Git
      assert.deepStrictEqual(yield* git.changed('HEAD~1..HEAD'), ['src/a.ts'])
      for (const text of [yield* git.diff('HEAD~1..HEAD'), yield* git.written('HEAD~1..HEAD')]) {
        assert.include(text, 'src/a.ts')
        assert.notInclude(text, 'repos/')
      }
    }).pipe(Effect.provide(Layer.merge(marked.layer, Layer.succeed(WorkingDir)(join(marked.dir, 'src'))))),
  )

  it.effect('a repository that marks nothing keeps every path', () =>
    Effect.gen(function* () {
      const git = yield* Git
      assert.deepStrictEqual(yield* git.changed('HEAD~1..HEAD'), ['repos/lib/b.ts', 'src/a.ts'])
      assert.strictEqual(yield* git.nameStatus(plain.dir, 'HEAD~1...HEAD'), 'M\trepos/lib/b.ts\nM\tsrc/a.ts')
      for (const text of [
        yield* git.diff('HEAD~1..HEAD'),
        yield* git.written('HEAD~1..HEAD'),
        yield* git.addedFrom(plain.dir, 'HEAD~1'),
      ]) {
        assert.include(text, 'repos/lib/b.ts')
      }
      assert.deepStrictEqual((yield* git.listFiles(plain.dir)).sort(), [
        'repos/lib/b.ts',
        'repos/lib/new.ts',
        'src/a.ts',
        'src/new.ts',
      ])
    }).pipe(Effect.provide(plain.layer)),
  )
})
