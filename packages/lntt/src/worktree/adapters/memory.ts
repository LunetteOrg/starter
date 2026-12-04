// The worktree area's ports in memory, for the specs: a workspace with its slot and the workspaces
// started; lock files in a map, each with the time it was last touched; the processes as given; a
// host that records the jobs it was handed; the briefs' templates, the bases and the approvals as
// given.

import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { WorktreeHost } from '../domain/agent.ts'
import { flat } from '../domain/agent.ts'
import type { Templates } from '../domain/brief.ts'
import type { Start, Started } from '../domain/start.ts'
import { Approvals } from '../ports/approvals.ts'
import { Bases, type CandidateRules } from '../ports/bases.ts'
import { Briefs } from '../ports/briefs.ts'
import { Host, StartFailed } from '../ports/host.ts'
import { type LockFile, LockFiles, Pids } from '../ports/lock-files.ts'
import { Workspace } from '../ports/workspace.ts'

export interface WorkspaceState {
  slot: number
  // The main checkout.
  main?: string
  // The workspaces started, in order.
  started?: { branch: string; base: string; path: string }[]
  // Each folder's real path, when it differs from the one given.
  folders?: Record<string, string>
}

export const WorkspaceMemory = (state: WorkspaceState) =>
  Layer.succeed(Workspace)(
    Workspace.of({
      slot: Effect.sync(() => state.slot),
      main: Effect.sync(() => state.main ?? '/repo'),
      start: (place) =>
        Effect.sync(() => {
          state.started ??= []
          state.started.push(place)
        }),
      folder: (path) => Effect.sync(() => state.folders?.[path] ?? path),
    }),
  )

export interface HostState {
  readonly kind: WorktreeHost
  // The jobs handed to the host, in order.
  readonly opened: Start[]
  // A host that refuses every job, with this message.
  fails?: string
  // A host whose reply names no folder.
  noPath?: boolean
  readonly cli?: string | null
}

export const hostState = (kind: WorktreeHost, more: Partial<HostState> = {}): HostState => ({
  kind,
  opened: [],
  ...more,
})

// The workspace of a job is <root>/.worktrees/<branch, flat>; the agent's handle is `agent-<n>`.
export const HostMemory = (state: HostState) =>
  Layer.succeed(Host)(
    Host.of({
      kind: state.kind,
      open: (job) =>
        Effect.suspend(() => {
          state.opened.push(job)
          if (state.fails !== undefined) return Effect.fail(new StartFailed({ message: state.fails }))
          const started: Started = {
            host: state.kind,
            issue: job.issue,
            branch: job.branch,
            path: state.noPath ? null : `${job.root}/.worktrees/${flat(job.branch)}`,
            agent: job.agent ? `agent-${state.opened.length}` : null,
          }
          return Effect.succeed(job.parent ? { ...started, parent: job.parent } : started)
        }),
      cli: Effect.succeed(state.cli ?? null),
    }),
  )

export const BriefsMemory = (templates: Templates) =>
  Layer.succeed(Briefs)(Briefs.of({ templates: Effect.succeed(templates) }))

export interface BasesState {
  // The project's base for a new branch and for a hotfix.
  readonly new: string
  readonly hotfix: string
  // The bases asked, in order: a name given, or the kind.
  readonly asked: string[]
  // What the rules were when the project's base was asked.
  rules?: CandidateRules
}

export const BasesMemory = (state: BasesState) =>
  Layer.succeed(Bases)(
    Bases.of({
      given: (name) =>
        Effect.sync(() => {
          state.asked.push(name)
          return `origin/${name}`
        }),
      project: (rules, kind) =>
        Effect.sync(() => {
          state.asked.push(kind)
          state.rules = rules
          return { ref: state[kind], said: `base ${state[kind]} (${kind})` }
        }),
    }),
  )

export const ApprovalsMemory = (approved: Map<string, Set<number>>) =>
  Layer.succeed(Approvals)(
    Approvals.of({
      approved: (theme) => Effect.sync(() => new Set(approved.get(theme) ?? [])),
      approve: (theme, issues) =>
        Effect.sync(() => void approved.set(theme, new Set([...(approved.get(theme) ?? []), ...issues]))),
    }),
  )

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
