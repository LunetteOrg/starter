// The copy of the project the tests run in for coverage: a scratch git worktree holding the project
// at HEAD with the uncommitted changes laid over it, a resource of the current scope, removed
// however the command ends.

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import type { PlatformError } from 'effect/PlatformError'
import { Git } from '../../platform/git.ts'
import { CheckFailed } from '../ports/project-tree.ts'

// A copy of the project at HEAD with the uncommitted changes laid over it, in a git worktree of its
// own under the system's temp folder, a resource of the current scope. The dependencies are shared
// with the project: a pnpm store is linked, the links into it (workspace packages included) are
// copied as they are, so that they point inside the scratch. `root` is the project's root inside it.
export const scratch = Effect.fnUntraced(function* (root: string) {
  const git = yield* Git
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const failed = (what: string) => (error: { message: string }) =>
    new CheckFailed({ message: `${what} failed in ${root}: ${error.message.split('\n')[0]}` })
  const top = yield* git
    .topOf(root)
    .pipe(Effect.flatMap(fs.realPath), Effect.mapError(failed('git rev-parse --show-toplevel')))
  // A run killed outright leaves its registration behind: clear those first.
  yield* git.pruneWorktrees(top).pipe(Effect.ignore)
  const prefix = path.relative(top, yield* fs.realPath(root))
  const acquire = Effect.gen(function* () {
    const dir = yield* fs.realPath(yield* fs.makeTempDirectory({ prefix: 'lntt-scratch-' }))
    return { dir, tree: path.join(dir, 'tree') }
  })
  const release = ({ dir, tree }: { dir: string; tree: string }) =>
    Effect.gen(function* () {
      yield* git.removeWorktree(top, tree).pipe(Effect.ignore)
      yield* fs.remove(dir, { recursive: true, force: true }).pipe(Effect.ignore)
      yield* git.pruneWorktrees(top).pipe(Effect.ignore)
    })
  const { tree } = yield* Effect.acquireRelease(acquire, release)
  yield* git.addWorktree(top, tree).pipe(Effect.mapError(failed('git worktree add')))
  // Uncommitted work: modified and new files copied, deleted ones removed.
  const changed = new Set([
    ...(yield* git.changedFromHead(top).pipe(Effect.mapError(failed('git diff')))),
    ...(yield* git.listFiles(top, { others: true }).pipe(Effect.mapError(failed('git ls-files')))),
  ])
  for (const file of changed) {
    const source = path.join(top, file)
    const target = path.join(tree, file)
    if (yield* fs.exists(source)) {
      yield* fs.makeDirectory(path.dirname(target), { recursive: true })
      yield* copyEntry(source, target)
    } else yield* fs.remove(target, { force: true })
  }
  const ignored = yield* git.ignoredDirectories(top).pipe(Effect.mapError(failed('git ls-files')))
  for (const modules of ignored.filter((p) => /(^|\/)node_modules\/$/.test(p)).map((p) => p.slice(0, -1))) {
    yield* mirrorNodeModules(path.join(top, modules), path.join(tree, modules))
  }
  return { root: path.join(tree, prefix) }
})

// A file or a symbolic link copied as it is (a link keeps its target, relative or not), a
// directory with what it holds.
const copyEntry: (from: string, to: string) => Effect.Effect<void, PlatformError, FileSystem.FileSystem | Path.Path> =
  Effect.fnUntraced(function* (from: string, to: string) {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const link = yield* fs.readLink(from).pipe(Effect.option)
    if (link._tag === 'Some') return yield* fs.symlink(link.value, to)
    const info = yield* fs.stat(from)
    if (info.type !== 'Directory') return yield* fs.copyFile(from, to)
    yield* fs.makeDirectory(to, { recursive: true })
    for (const entry of yield* fs.readDirectory(from)) yield* copyEntry(path.join(from, entry), path.join(to, entry))
  })

// A node_modules folder in the scratch: linked whole when it is no pnpm folder, else its entries
// copied as they are and its .pnpm store linked.
const mirrorNodeModules = Effect.fnUntraced(function* (from: string, to: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  yield* fs.makeDirectory(path.dirname(to), { recursive: true })
  if (!(yield* fs.exists(path.join(from, '.pnpm')))) return yield* fs.symlink(from, to)
  yield* fs.makeDirectory(to)
  for (const entry of yield* fs.readDirectory(from)) {
    const source = path.join(from, entry)
    if (entry === '.pnpm') yield* fs.symlink(source, path.join(to, entry))
    else yield* copyEntry(source, path.join(to, entry))
  }
})
