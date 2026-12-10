// The ci:local lock on Effect: one run at a time, so parallel worktrees queue instead of starving
// each other's tests. Its files through CiLockFiles, the time through the Clock, the processes
// through CiProcesses; its rules are plain (src/ci/domain/lock.ts). `ciLock` takes it as
// a resource of the current scope: released when the scope closes, whether the run ended, failed
// or was interrupted.

import * as Clock from 'effect/Clock'
import * as Data from 'effect/Data'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import {
  failureReason,
  GROUP_WAIT_MS,
  GUARD_STALE_MS,
  held,
  holderKey,
  type LockScope,
  lockFailure,
  lockPath,
  type Owner,
  ours,
  overdue,
  POLL_MS,
  parse,
  RELEASE_WAIT_MS,
  record,
  SHORT_PAUSE_MS,
  tookLine,
  unreadable,
  type Verdict,
  waitingLine,
  withGroup,
} from '../domain/lock.ts'
import { CiLockFiles } from '../ports/ci-lock-files.ts'
import { CiProcesses } from '../ports/ci-processes.ts'
import { LocalCommit } from '../ports/local-commit.ts'

// The lock could not be taken: one line, naming the lock and --no-lock.
export class CiLockError extends Data.TaggedError('CiLockError')<{ message: string }> {}

export interface CiLock {
  path: string
  // The record as published: `started` is the moment the lock was taken.
  owner: Owner
  // Records the process group of the step being run (null once it is gone), so a waiter does not
  // take the lock over from a step that outlived its owner. A record that cannot be rewritten
  // leaves the lock to the owner's pid alone.
  setGroup: (group: number | null) => Effect.Effect<void>
}

// Removes the guard left by a crash, `seen` its content, if it is still that guard and still old;
// whether it did. It is judged aside, so that of two waiters that judged it stale only one gets
// it. While it is aside a third run can take the guard: that instant stays open, and the age is
// checked again right before it to keep it rare.
const removeStaleGuard = Effect.fnUntraced(function* (guard: string, seen: string) {
  const files = yield* CiLockFiles
  const old = (at: number | null) =>
    Effect.map(Clock.currentTimeMillis, (now) => at !== null && now - at > GUARD_STALE_MS)
  if (!(yield* old(yield* files.modified(guard)))) return
  yield* files.removeIf(guard, ({ text, modified }) => (text === seen ? old(modified) : Effect.succeed(false)))
})

// The takeover guard: every change to a published lock (a stale one removed, a release, a new
// process group recorded) happens under it, so none of them acts on a record another run has just
// replaced. Gives its release, or null while another run holds it; a guard left by a crash is
// removed, and the next attempt takes it.
const takeGuard = Effect.fnUntraced(function* (path: string) {
  const files = yield* CiLockFiles
  const guard = `${path}.takeover`
  const token = crypto.randomUUID()
  if (yield* files.claim(guard, token)) {
    return Option.some(
      Effect.gen(function* () {
        if ((yield* files.read(guard)) === token) yield* files.remove(guard)
      }).pipe(Effect.ignore),
    )
  }
  yield* Effect.gen(function* () {
    const seen = yield* files.read(guard)
    if (seen !== null) yield* removeStaleGuard(guard, seen)
  }).pipe(Effect.ignore)
  return Option.none<Effect.Effect<void>>()
})

// A change under the guard: waits for it in short steps, up to `waitMs`, then gives up without
// making the change; whether it made it.
const withGuard = Effect.fnUntraced(function* <E, R>(path: string, waitMs: number, change: Effect.Effect<void, E, R>) {
  const until = (yield* Clock.currentTimeMillis) + waitMs
  let free = yield* takeGuard(path)
  while (Option.isNone(free)) {
    if ((yield* Clock.currentTimeMillis) >= until) return false
    yield* Effect.sleep(Duration.millis(10))
    free = yield* takeGuard(path)
  }
  yield* change.pipe(Effect.ensuring(free.value))
  return true
})

const current = (path: string) =>
  Effect.flatMap(CiLockFiles, (files) => Effect.map(files.read(path), (text) => (text === null ? null : parse(text))))

// Removes the lock if its record is still the one `owner` published; false when the guard stayed
// taken for `waitMs`.
export const release = (path: string, owner: Owner, waitMs = RELEASE_WAIT_MS) =>
  withGuard(
    path,
    waitMs,
    Effect.gen(function* () {
      const files = yield* CiLockFiles
      if (ours(yield* current(path), owner)) yield* files.remove(path)
    }),
  )

// Rewrites the record with the step's process group, while it is still the one `owner` published.
export const recordGroup = (path: string, owner: Owner, group: number | null, waitMs = GROUP_WAIT_MS) =>
  withGuard(
    path,
    waitMs,
    Effect.gen(function* () {
      const files = yield* CiLockFiles
      if (ours(yield* current(path), owner)) yield* files.replace(path, record(withGroup(owner, group)))
    }),
  )

const judge = Effect.fnUntraced(function* (text: string, path: string) {
  const processes = yield* CiProcesses
  const owner = parse(text)
  const now = yield* Clock.currentTimeMillis
  if (!owner) return unreadable(path, now, yield* (yield* CiLockFiles).modified(path))
  const late = overdue(path, owner, now)
  if (late) return late
  const alive = yield* processes.alive(owner.pid)
  const group = !alive && owner.group !== undefined ? yield* processes.groupAlive(owner.group) : false
  return held(path, owner, now, alive, group) satisfies Verdict
})

// Removes the stale lock under the takeover guard, and only if it is still the record judged
// stale: a lock another run took meanwhile stays ('changed'). 'busy' while another run holds the
// guard.
const removeStale = Effect.fnUntraced(function* (path: string, text: string) {
  const files = yield* CiLockFiles
  const free = yield* takeGuard(path)
  if (Option.isNone(free)) return 'busy' as const
  return yield* Effect.gen(function* () {
    if ((yield* files.read(path)) !== text) return 'changed' as const
    yield* files.remove(path)
    return 'removed' as const
  }).pipe(Effect.ensuring(free.value))
})

export interface LockInput {
  path: string
  worktree: string
  log: (line: string) => Effect.Effect<void>
}

// Takes the lock, waiting for its holder as long as it runs; not released here (ciLock releases it
// with its scope).
export const acquire = Effect.fnUntraced(function* (input: LockInput) {
  const files = yield* CiLockFiles
  const processes = yield* CiProcesses
  yield* files.prepare(input.path)
  const announced = new Set<string>()
  const interval = files.poll ?? POLL_MS
  const pause = Duration.millis(Math.min(interval, SHORT_PAUSE_MS))
  let waitingSince: number | null = null
  for (;;) {
    const now = yield* Clock.currentTimeMillis
    const owner: Owner = {
      pid: processes.self,
      host: processes.host,
      worktree: input.worktree,
      started: new Date(now).toISOString(),
    }
    if (yield* files.publish(input.path, record(owner))) {
      if (waitingSince !== null) yield* input.log(tookLine(now - waitingSince))
      return owner
    }
    const text = yield* files.read(input.path)
    if (text === null) {
      // Released between the attempt and the read: the next attempt likely takes it.
      yield* Effect.sleep(pause)
      continue
    }
    const verdict = yield* judge(text, input.path)
    if ('stale' in verdict) {
      const removal = yield* removeStale(input.path, text)
      if (removal === 'removed') yield* input.log(verdict.stale)
      if (removal === 'busy') yield* Effect.sleep(pause)
      continue
    }
    if ('owner' in verdict) {
      const key = holderKey(verdict.owner, verdict.orphan)
      if (!announced.has(key)) {
        announced.add(key)
        yield* input.log(waitingLine(input.path, verdict.owner, verdict.orphan, yield* Clock.currentTimeMillis))
      }
    }
    waitingSince ??= yield* Clock.currentTimeMillis
    yield* Effect.sleep(Duration.millis(interval))
  }
})

// Where the lock of `scope` is, in the lock folder `dir`: the project scope names it after the
// repository.
const lockFile = Effect.fnUntraced(function* (dir: string, scope: LockScope) {
  if (scope === 'machine') return lockPath(dir, scope, '', '')
  const commonDir = yield* Effect.flatMap(LocalCommit, (commit) => commit.repository)
  const digest = yield* Effect.promise(() => crypto.subtle.digest('SHA-256', new TextEncoder().encode(commonDir)))
  const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return lockPath(dir, scope, commonDir, hash)
})

// The lock as a resource of the current scope. A lock that cannot be taken is a CiLockError; one
// that cannot be given back is one line, and the run's outcome stands: its record goes stale by
// the dead pid.
export const ciLock = (input: Omit<LockInput, 'path'> & { scope: LockScope }) =>
  Effect.gen(function* () {
    const { dir } = yield* CiLockFiles
    const path = yield* lockFile(dir, input.scope).pipe(
      Effect.mapError((error) => new CiLockError({ message: lockFailure(error, dir) })),
    )
    const services = yield* Effect.context<CiLockFiles>()
    const owner = yield* Effect.acquireRelease(
      acquire({ ...input, path }).pipe(
        Effect.mapError((error) => new CiLockError({ message: lockFailure(error, path) })),
      ),
      (owner) =>
        release(path, owner).pipe(
          Effect.map((done) => (done ? null : `the guard stayed taken for ${RELEASE_WAIT_MS} ms`)),
          Effect.catch((error) => Effect.succeed(failureReason(error))),
          Effect.flatMap((reason) =>
            reason === null
              ? Effect.void
              : input.log(`lntt ci: cannot give the ci:local lock back (${reason}) — ${path}`),
          ),
        ),
    )
    return {
      path,
      owner,
      setGroup: (group) => recordGroup(path, owner, group).pipe(Effect.ignore, Effect.provideContext(services)),
    } satisfies CiLock
  })
