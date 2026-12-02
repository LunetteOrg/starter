// Where `lntt check tests touched` runs the tests for coverage: a scratch git worktree holding the
// project at HEAD with the uncommitted changes laid over it, so the working tree is never written,
// and TestRunner, which runs one test command there.
//
// On Effect (docs/adr/effect-in-lntt.md): the scratch worktree is a resource of the command's scope
// (acquireRelease), removed however the command ends; TestRunner's live layer starts each command in
// a process group of its own that its timeout or an interrupt stops with SIGKILL.

import * as Context from 'effect/Context'
import type * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { ChildProcessSpawner } from 'effect/process'
import * as Stream from 'effect/Stream'
import { Git } from '../platform/git.ts'
import { start } from '../platform/process.ts'
import { CheckFailed } from './areas.ts'

// ---- running a test file ---------------------------------------------------------

export interface TestRun {
  // null when the run did not end on its own (its timeout).
  code: number | null
  // stdout and stderr, as they came.
  output: string
  timedOut: boolean
}

// One shell command in `cwd`, stopped past `timeout`.
export class TestRunner extends Context.Service<
  TestRunner,
  { readonly run: (command: string, cwd: string, timeout: Duration.Duration) => Effect.Effect<TestRun> }
>()('@lntt/lntt/check/scratch/TestRunner') {}

// The environment tests start in: the one lntt runs in, less what makes a nested
// `node --test` act as a child of the one that runs lntt.
export function testEnv(base: Record<string, string | undefined>): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...base, FORCE_COLOR: '0', NO_COLOR: '1' }
  for (const name of Object.keys(env)) if (name.startsWith('NODE_TEST')) delete env[name]
  return env
}

// A command through the spawner, `sh -c`, in a process group of its own: its timeout interrupts
// it, and the spawner sends SIGKILL to the group, so nothing it started outlives it.
export const runShell = (
  command: string,
  cwd: string,
  timeout: Duration.Duration,
  env: Record<string, string | undefined>,
) =>
  Effect.gen(function* () {
    const run = Effect.scoped(
      Effect.gen(function* () {
        const child = yield* start('sh', ['-c', command], {
          cwd,
          env: testEnv(env),
          extendEnv: false,
          stdin: 'ignore',
          killSignal: 'SIGKILL',
        })
        const [output, code] = yield* Effect.all([Stream.mkString(Stream.decodeText(child.all)), child.exitCode], {
          concurrency: 'unbounded',
        })
        return { code: Number(code), output, timedOut: false } satisfies TestRun
      }),
    )
    const ended = yield* Effect.timeoutOption(run, timeout)
    return ended._tag === 'Some' ? ended.value : ({ code: null, output: '', timedOut: true } satisfies TestRun)
  }).pipe(
    // A shell that cannot start is a command that did not pass.
    Effect.catchTag('PlatformError', (error) => Effect.succeed({ code: 127, output: error.message, timedOut: false })),
  )

// The tests on the machine, with lntt's environment.
export const TestRunnerLive = Layer.effect(TestRunner)(
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    return TestRunner.of({
      run: (command, cwd, timeout) =>
        runShell(command, cwd, timeout, process.env).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        ),
    })
  }),
)

// ---- the scratch worktree --------------------------------------------------------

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
const copyEntry: (
  from: string,
  to: string,
) => Effect.Effect<void, import('effect/PlatformError').PlatformError, FileSystem.FileSystem | Path.Path> =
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
