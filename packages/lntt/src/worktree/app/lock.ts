// The worktree's lock (the rules of who holds it: ../domain/holder.ts), through the LockFiles and
// Pids ports. A command holds it with lockWorktree, a resource of its scope: taken atomically,
// touched by a heartbeat fiber of the same scope, and released when the scope closes, whether the
// command succeeded, failed or was interrupted (docs/adr/effect-in-lntt.md).

import * as Clock from 'effect/Clock'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import { GUARD_MS, HEARTBEAT_MS, judge, lockPath, namedPid } from '../domain/holder.ts'
import { LockedError, LockFiles, Pids } from '../ports/lock-files.ts'

// Who holds the lock, null when nobody does or the lock cannot be read.
const holder = Effect.fnUntraced(function* (lock: string) {
  const files = yield* LockFiles
  const pids = yield* Pids
  const read = yield* files.read(lock)
  if (read === null) return null
  const now = yield* Clock.currentTimeMillis
  const pid = namedPid(read.text)
  const seen = pid === null ? false : yield* pids.visible(pid)
  return judge(read.text, now - read.touchedAt, pids.self, seen)
})

// Who holds the lock of the worktree whose git directory is `gitDir`, null when nobody does: what
// lntt review status reads, never taking it.
export const heldBy = (gitDir: string) => holder(lockPath(gitDir))

// The lock names this process.
const mine = Effect.fnUntraced(function* (lock: string) {
  const read = yield* (yield* LockFiles).read(lock)
  return read !== null && namedPid(read.text) === (yield* Pids).self
})

// Removing a dead lock is serialised by a guard file: of two runs that judged the lock dead, the
// second finds it alive again once the first has created its own, and leaves it.
const takeOver = Effect.fnUntraced(function* (lock: string) {
  const files = yield* LockFiles
  const guard = `${lock}.takeover`
  if (!(yield* files.create(guard, ''))) {
    // Removing an old guard is not atomic: two runs that both find it old can remove each
    // other's new one. It takes a crash inside a takeover of a few milliseconds, then two runs
    // starting in the same 10 seconds; the worst case is the race a guard removes.
    const now = yield* Clock.currentTimeMillis
    const old = yield* files.read(guard)
    if (old !== null && now - old.touchedAt > GUARD_MS) yield* files.remove(guard).pipe(Effect.ignore)
    yield* Effect.sleep(Duration.millis(20))
    return
  }
  yield* Effect.gen(function* () {
    if ((yield* holder(lock)) === null) yield* files.remove(lock)
  }).pipe(Effect.ensuring(files.remove(guard).pipe(Effect.ignore)))
})

// Takes the lock, created complete with the pid and the command, and atomically: of runs started
// together, one gets it. It is not released here: lockWorktree releases it with its scope.
// `judgedDead` is for tests: it runs between a run judging the lock dead and removing it.
export const acquire = Effect.fnUntraced(function* (
  gitDir: string,
  command: string,
  options: { judgedDead?: Effect.Effect<void, never, LockFiles> } = {},
) {
  const files = yield* LockFiles
  const lock = lockPath(gitDir)
  const text = `${(yield* Pids).self} ${command}`
  for (let attempt = 0; attempt < 50; attempt++) {
    if (yield* files.create(lock, text)) return
    const other = yield* holder(lock)
    if (other !== null) return yield* new LockedError({ holder: other })
    if (options.judgedDead) yield* options.judgedDead
    yield* takeOver(lock)
  }
  return yield* new LockedError({ holder: null })
})

// Removes the lock when it still names this process: a lock another command took since is its own.
const release = Effect.fnUntraced(function* (lock: string) {
  if (yield* mine(lock)) yield* (yield* LockFiles).remove(lock)
})

// The holder touches its lock, while it still names this process.
const touch = Effect.fnUntraced(function* (lock: string) {
  if (!(yield* mine(lock))) return
  yield* (yield* LockFiles).touch(lock, yield* Clock.currentTimeMillis)
})

// The worktree's lock as a resource of the current scope: released when the scope closes, the
// heartbeat, every HEARTBEAT_MS or `options.heartbeat`, stopped first. A lock another command
// holds fails with LockedError.
export const lockWorktree = (
  gitDir: string,
  command: string,
  options: { heartbeat?: Duration.Input; judgedDead?: Effect.Effect<void, never, LockFiles> } = {},
) =>
  Effect.gen(function* () {
    const lock = lockPath(gitDir)
    yield* Effect.acquireRelease(acquire(gitDir, command, options), () => release(lock).pipe(Effect.ignore))
    const every = options.heartbeat ?? Duration.millis(HEARTBEAT_MS)
    yield* Effect.forkScoped(Effect.forever(Effect.sleep(every).pipe(Effect.andThen(touch(lock).pipe(Effect.ignore)))))
  })
