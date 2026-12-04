// The worktree area's ports in memory, for the specs: the workspace's slot as given; lock files in
// a map, each with the time it was last touched; the processes as given.

import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { type LockFile, LockFiles, Pids } from '../ports/lock-files.ts'
import { Workspace } from '../ports/workspace.ts'

export const WorkspaceMemory = (state: { slot: number }) =>
  Layer.succeed(Workspace)(Workspace.of({ slot: Effect.sync(() => state.slot) }))

export interface LockFilesState {
  readonly files: Map<string, LockFile>
  // A path whose every create finds its file already there, as when other runs keep taking it.
  readonly taken?: string
  // The creates asked, in order.
  readonly created: string[]
}

export const lockFilesState = (options: { taken?: string } = {}): LockFilesState => ({
  files: new Map(),
  created: [],
  ...options,
})

export const LockFilesMemory = (state: LockFilesState) =>
  Layer.succeed(LockFiles)(
    LockFiles.of({
      create: (path, text) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          state.created.push(path)
          if (state.taken === path || state.files.has(path)) return false
          state.files.set(path, { text, touchedAt: now })
          return true
        }),
      read: (path) => Effect.sync(() => state.files.get(path) ?? null),
      touch: (path, at) =>
        Effect.sync(() => {
          const file = state.files.get(path)
          if (file) state.files.set(path, { ...file, touchedAt: at })
        }),
      remove: (path) => Effect.sync(() => void state.files.delete(path)),
    }),
  )

export const PidsMemory = (pids: { self: number; running: number[] }) =>
  Layer.succeed(Pids)(
    Pids.of({ self: pids.self, visible: (pid) => Effect.succeed(pid === pids.self || pids.running.includes(pid)) }),
  )
