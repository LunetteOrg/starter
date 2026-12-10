import { assert, describe, it } from '@effect/vitest'
import * as ByteSize from 'effect/ByteSize'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import * as PlatformError from 'effect/PlatformError'
import { Git, GitError } from '../../platform/git.ts'
import { filesAt } from '../../testing/fixtures.ts'
import { ProjectTree } from '../ports/project-tree.ts'
import { ProjectTreeFiles, readTree } from './files.ts'

// A file system whose files are there and cannot be read.
const unreadable = () => {
  const denied = (path: string) =>
    Effect.fail(
      PlatformError.systemError({
        _tag: 'PermissionDenied',
        module: 'FileSystem',
        method: 'readFile',
        pathOrDescriptor: path,
      }),
    )
  return Layer.succeed(FileSystem.FileSystem)(
    FileSystem.makeNoop({
      stat: () => Effect.succeed({ type: 'File', size: ByteSize.bytes(5) } as FileSystem.File.Info),
      exists: denied,
      readFileString: denied,
    }),
  )
}

describe('the project as read', () => {
  it.effect('reads the files listed and those named besides them; a listed path that is gone leaves the list', () =>
    Effect.gen(function* () {
      const fs = filesAt('/repo', { 'a.md': 'alpha', 'docs/b.md': 'beta', 'outside-list.md': 'gamma' })
      const tree = yield* readTree('/repo', ['a.md', 'docs/b.md', 'deleted.md', 'docs'], ['outside-list.md']).pipe(
        Effect.provide(Layer.mergeAll(fs.layer, Path.layer)),
      )
      assert.deepStrictEqual(tree.files, ['a.md', 'docs/b.md', 'docs'])
      assert.strictEqual(tree.text('docs/b.md'), 'beta')
      assert.strictEqual(tree.text('./a.md'), 'alpha')
      assert.strictEqual(tree.text('outside-list.md'), 'gamma')
      assert.strictEqual(tree.text('deleted.md'), null)
      // A folder is there, and no file.
      assert.strictEqual(tree.isFile('docs'), false)
      assert.strictEqual(tree.size('a.md'), 5)
    }),
  )

  it.effect('a binary file, or one past the limit, is there with its size and no text', () =>
    Effect.gen(function* () {
      const texts = {
        'logo.png': 'not text',
        'LOGO.PNG': 'not text',
        'big.md': 'x'.repeat(11),
        'at.md': 'y'.repeat(10),
      }
      const fs = filesAt('/repo', texts)
      const tree = yield* readTree('/repo', Object.keys(texts), [], 10).pipe(
        Effect.provide(Layer.mergeAll(fs.layer, Path.layer)),
      )
      assert.deepStrictEqual(
        Object.keys(texts).map((f) => [tree.isFile(f), tree.size(f), tree.text(f)]),
        [
          [true, 8, null],
          [true, 8, null],
          [true, 11, null],
          [true, 10, 'y'.repeat(10)],
        ],
      )
    }),
  )

  it.effect('a file that is there and cannot be read fails the read, never a silent pass', () =>
    Effect.gen(function* () {
      const read = yield* readTree('/repo', ['a.md']).pipe(
        Effect.provide(Layer.mergeAll(unreadable(), Path.layer)),
        Effect.flip,
      )
      assert.strictEqual(read._tag, 'PlatformError')
    }),
  )
})

describe('ProjectTreeFiles', () => {
  const on = (git: Partial<Git['Service']>, texts: Record<string, string> = {}) =>
    ProjectTreeFiles.pipe(Layer.provide(Layer.mergeAll(Git.memory(git), filesAt('/repo', texts).layer, Path.layer)))
  const refused = (output: string) => ({
    listFiles: () => Effect.fail(new GitError({ args: ['ls-files'], output })),
  })

  it.effect('lists what git lists, the vendored marking read from the ref given', () =>
    Effect.gen(function* () {
      const asked: unknown[] = []
      const layer = on({
        listFiles: (dir, list) => {
          asked.push([dir, list])
          return Effect.succeed(['a.md'])
        },
      })
      const list = (attrs?: string) =>
        Effect.flatMap(ProjectTree, (project) => project.list('/repo', attrs)).pipe(Effect.provide(layer))
      assert.deepStrictEqual(yield* list('main'), ['a.md'])
      yield* list()
      assert.deepStrictEqual(asked, [
        ['/repo', { attrs: 'main' }],
        ['/repo', {}],
      ])
    }),
  )

  it.effect('a folder that is no repository, and attributes git cannot read, each say which it is', () =>
    Effect.gen(function* () {
      const why = (output: string, attrs?: string) =>
        Effect.flatMap(ProjectTree, (project) => Effect.flip(project.list('/repo', attrs))).pipe(
          Effect.map((error) => error.message),
          Effect.provide(on(refused(output))),
        )
      assert.strictEqual(
        yield* why('not a git repository'),
        'git cannot list the files of /repo: lntt check reads a git repository',
      )
      assert.strictEqual(
        yield* why('fatal: bad --attr-source or GIT_ATTR_SOURCE\n', 'nowhere'),
        'git cannot list the files of /repo with the attributes of nowhere (a ref of this repository, read by git 2.40 or later): fatal: bad --attr-source or GIT_ATTR_SOURCE',
      )
    }),
  )

  it.effect('a file that cannot be read is the port’s failure, whichever way it is asked for', () =>
    Effect.gen(function* () {
      const project = yield* ProjectTree
      const failures = [
        yield* Effect.flip(project.read('/repo', ['a.md'], [])),
        yield* Effect.flip(project.text('/repo', 'a.md')),
        yield* Effect.flip(project.exists('/repo', 'a.md')),
      ]
      for (const failure of failures) {
        assert.strictEqual(failure._tag, 'CheckFailed')
        assert.match(failure.message, /PermissionDenied.*a\.md/)
      }
    }).pipe(
      Effect.provide(ProjectTreeFiles.pipe(Layer.provide(Layer.mergeAll(Git.memory({}), unreadable(), Path.layer)))),
    ),
  )

  it.effect('a file’s text is null for a folder or a path that is not there', () =>
    Effect.gen(function* () {
      const project = yield* ProjectTree
      assert.strictEqual(yield* project.text('/repo', 'docs/a.md'), 'alpha')
      assert.strictEqual(yield* project.text('/repo', 'docs'), null)
      assert.strictEqual(yield* project.text('/repo', 'gone.md'), null)
      assert.deepStrictEqual(
        [yield* project.exists('/repo', 'docs/a.md'), yield* project.exists('/repo', 'gone.md')],
        [true, false],
      )
    }).pipe(Effect.provide(on({}, { 'docs/a.md': 'alpha' }))),
  )
})
