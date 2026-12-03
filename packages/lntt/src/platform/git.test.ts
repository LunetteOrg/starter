// platform/git.ts against a real git, in a temp dir: a file inside a folder .gitattributes marks
// linguist-vendored is not the project's, and the operations that read the project's changes and
// files leave it out, the marking read from the base of the comparison when one is given
// (docs/adr/review-agents.md, the vendored paths); a project that marks nothing keeps every path.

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

// The commits `base`, then `change`: a file of the project in src/, one at the top and one under
// repos/; then a new file in src/ and in repos/, not yet added. With `marked`, .gitattributes marks
// repos/ vendored in `base`; with `widened`, a last commit `widen` marks every path vendored and
// changes src/a.ts again.
function repository(name: string, { marked, widened = false }: { marked: boolean; widened?: boolean }) {
  const dir = join(top, name)
  const write = (path: string, text: string) => {
    mkdirSync(join(dir, path, '..'), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  const commit = (message: string) => {
    setup(dir, 'add', '.')
    setup(dir, 'commit', '-q', '-m', message)
  }
  mkdirSync(dir)
  setup(dir, 'init', '-q', '-b', 'main')
  if (marked) write('.gitattributes', 'repos/** linguist-vendored\n')
  for (const path of ['src/a.ts', 'top.ts', 'repos/lib/b.ts']) write(path, 'one\n')
  commit('base')
  for (const path of ['src/a.ts', 'top.ts', 'repos/lib/b.ts']) write(path, 'two\n')
  commit('change')
  if (widened) {
    write('.gitattributes', '* linguist-vendored\n')
    write('src/a.ts', 'three\n')
    commit('widen')
  }
  write('src/new.ts', 'new\n')
  write('repos/lib/new.ts', 'new\n')
  return { dir, layer: Layer.mergeAll(GitLive.pipe(Layer.provide(SpawnerLive)), Layer.succeed(WorkingDir)(dir)) }
}

const marked = repository('marked', { marked: true })
const plain = repository('plain', { marked: false })
const widened = repository('widened', { marked: true, widened: true })

// What every operation that reads a range from `base` says, the attributes read from `attrs`.
const readRange = (dir: string, base: string, attrs?: string) =>
  Effect.gen(function* () {
    const git = yield* Git
    return {
      changed: yield* git.changed(`${base}..HEAD`, attrs),
      diff: yield* git.diff(`${base}..HEAD`, attrs),
      written: yield* git.written(`${base}..HEAD`, attrs),
      nameStatus: (yield* git.nameStatus(dir, `${base}...HEAD`, attrs)) ?? '',
      added: yield* git.addedFrom(dir, base),
    }
  })

describe('Git on a repository with a vendored folder', () => {
  it.effect('the changes of a range leave the vendored folder out, the files at the top in', () =>
    Effect.gen(function* () {
      const read = yield* readRange(marked.dir, 'HEAD~1')
      assert.deepStrictEqual(read.changed, ['src/a.ts', 'top.ts'])
      assert.strictEqual(read.nameStatus, 'M\tsrc/a.ts\nM\ttop.ts')
      for (const text of [read.diff, read.written, read.added]) {
        assert.include(text, '+++ b/src/a.ts')
        assert.include(text, '+++ b/top.ts')
        assert.notInclude(text, 'repos/')
      }
    }).pipe(Effect.provide(marked.layer)),
  )

  it.effect('the files of the project leave the vendored folder out, tracked or new', () =>
    Effect.gen(function* () {
      const git = yield* Git
      assert.deepStrictEqual((yield* git.listFiles(marked.dir)).sort(), [
        '.gitattributes',
        'src/a.ts',
        'src/new.ts',
        'top.ts',
      ])
      assert.deepStrictEqual(yield* git.listFiles(marked.dir, { others: true }), ['src/new.ts'])
    }).pipe(Effect.provide(marked.layer)),
  )

  it.effect('a branch that marks every path vendored still shows its changes, read with the base marking', () =>
    Effect.gen(function* () {
      const git = yield* Git
      const base = 'HEAD~1'
      const read = yield* readRange(widened.dir, base, base)
      assert.deepStrictEqual(read.changed, ['.gitattributes', 'src/a.ts'])
      assert.strictEqual(read.nameStatus, 'M\t.gitattributes\nM\tsrc/a.ts')
      for (const text of [read.diff, read.written, read.added]) {
        assert.include(text, '+++ b/.gitattributes')
        assert.include(text, '+++ b/src/a.ts')
      }
      assert.deepStrictEqual(yield* git.listFiles(widened.dir, { others: true, attrs: base }), ['src/new.ts'])
      assert.deepStrictEqual((yield* git.listFiles(widened.dir, { attrs: base })).sort(), [
        '.gitattributes',
        'src/a.ts',
        'src/new.ts',
        'top.ts',
      ])
      assert.deepStrictEqual((yield* git.listFiles(widened.dir)).sort(), ['.gitattributes', 'top.ts'])
      // The added lines take the marking from `attrs` when it names another tree than the base.
      const added = yield* git.addedFrom(widened.dir, base, 'HEAD')
      assert.include(added, '+++ b/.gitattributes')
      assert.notInclude(added, 'src/a.ts')
      // With the branch's own marking, only the file at the top is left: .gitattributes, which shows
      // the widening.
      assert.deepStrictEqual(yield* git.changed(`${base}..HEAD`), ['.gitattributes'])
    }).pipe(Effect.provide(widened.layer)),
  )

  it.effect('what lntt check reads from a folder below the top stays in that folder', () =>
    Effect.gen(function* () {
      const git = yield* Git
      const src = join(marked.dir, 'src')
      assert.deepStrictEqual((yield* git.listFiles(src)).sort(), ['a.ts', 'new.ts'])
      assert.strictEqual(yield* git.nameStatus(src, 'HEAD~1...HEAD'), 'M\tsrc/a.ts')
      const added = yield* git.addedFrom(src, 'HEAD~1')
      assert.include(added, '+++ b/a.ts')
      assert.notInclude(added, 'top.ts')
    }).pipe(Effect.provide(marked.layer)),
  )

  it.effect('a range read from a folder below the top reads the whole project, less the vendored folder', () =>
    Effect.gen(function* () {
      const git = yield* Git
      assert.deepStrictEqual(yield* git.changed('HEAD~1..HEAD'), ['src/a.ts', 'top.ts'])
      for (const text of [yield* git.diff('HEAD~1..HEAD'), yield* git.written('HEAD~1..HEAD')]) {
        assert.include(text, '+++ b/top.ts')
        assert.notInclude(text, 'repos/')
      }
    }).pipe(Effect.provide(Layer.merge(marked.layer, Layer.succeed(WorkingDir)(join(marked.dir, 'src'))))),
  )

  it.effect('a repository that marks nothing keeps every path', () =>
    Effect.gen(function* () {
      const git = yield* Git
      const read = yield* readRange(plain.dir, 'HEAD~1')
      assert.deepStrictEqual(read.changed, ['repos/lib/b.ts', 'src/a.ts', 'top.ts'])
      assert.strictEqual(read.nameStatus, 'M\trepos/lib/b.ts\nM\tsrc/a.ts\nM\ttop.ts')
      for (const text of [read.diff, read.written, read.added]) assert.include(text, '+++ b/repos/lib/b.ts')
      assert.deepStrictEqual((yield* git.listFiles(plain.dir)).sort(), [
        'repos/lib/b.ts',
        'repos/lib/new.ts',
        'src/a.ts',
        'src/new.ts',
        'top.ts',
      ])
    }).pipe(Effect.provide(plain.layer)),
  )
})
