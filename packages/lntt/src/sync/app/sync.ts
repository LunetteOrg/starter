// `lntt sync`: the project brought to what lntt writes — the stubs of the shared skills, the
// managed block of AGENTS.md, the entries of .claude/settings.json and the synced lines of the
// workflows. Its root is where its configuration is. It asks only for ports: Shipped,
// ProjectFiles and ProjectConfig.

import * as Effect from 'effect/Effect'
import { ProjectConfig } from '../../config/ports/project-config.ts'
import { WorkingDir } from '../../ports/working-dir.ts'
import { withManagedBlock } from '../domain/agents-file.ts'
import { syncedWorkflows } from '../domain/automated.ts'
import { SETTINGS, syncedSettings } from '../domain/claude-settings.ts'
import { CLASH, clashes, SKILL_DIRS, stubNames } from '../domain/skills.ts'
import { ProjectFiles } from '../ports/project-files.ts'
import { Shipped, SyncFailed } from '../ports/shipped.ts'
import { AGENTS_FILE, block, foldersIn, stubOf, workflowsOf } from './read.ts'

export const syncAgentsBlock = Effect.fnUntraced(function* (root: string) {
  const files = yield* ProjectFiles
  yield* files.write(root, AGENTS_FILE, withManagedBlock(yield* files.read(root, AGENTS_FILE), yield* block))
})

// Writes a stub for every shared skill, whole (a stub folder holds its SKILL.md only), and
// removes the stubs of skills the package no longer has. Writes nothing while a skill of the
// project's own has a shared skill's name.
export const syncSkills = Effect.fnUntraced(function* (root: string) {
  const files = yield* ProjectFiles
  const names = yield* (yield* Shipped).skills
  const clashing: string[] = []
  for (const dir of SKILL_DIRS) {
    for (const name of names) {
      if (clashes(yield* files.folder(root, `${dir}/${name}`))) clashing.push(`${dir}/${name}`)
    }
  }
  if (clashing.length > 0) return yield* new SyncFailed({ message: CLASH(clashing) })
  for (const dir of SKILL_DIRS) {
    const folders = yield* foldersIn(root, dir)
    for (const name of stubNames(folders).filter((n) => !names.includes(n))) yield* files.remove(root, `${dir}/${name}`)
    for (const name of names) yield* files.holdOnly(root, `${dir}/${name}`, 'SKILL.md', yield* stubOf(name))
  }
})

export const syncSettings = Effect.fnUntraced(function* (root: string) {
  const files = yield* ProjectFiles
  const current = yield* files.read(root, SETTINGS)
  const next = yield* Effect.try({
    try: () => syncedSettings(current),
    catch: (error) => new SyncFailed({ message: error instanceof Error ? error.message : String(error) }),
  })
  if (next !== null) yield* files.write(root, SETTINGS, next)
})

// Rewrites the marked lines that differ; the files written.
export const syncWorkflows = Effect.fnUntraced(function* (root: string, data: Record<string, unknown>) {
  const files = yield* ProjectFiles
  const stale = syncedWorkflows(yield* workflowsOf(root), data)
  for (const { path, text } of stale) yield* files.write(root, path, text)
  return stale.map((w) => w.path)
})

// Everything lntt sync writes in the project at `root`, configured by `data`. The skills first:
// a clash with a project skill stops the command before any write.
export const syncProject = Effect.fnUntraced(function* (root: string, data: Record<string, unknown>) {
  yield* syncSkills(root)
  yield* syncAgentsBlock(root)
  yield* syncSettings(root)
  yield* syncWorkflows(root, data)
})

// The project of the working directory, from its configuration file (<root>/.agents/config.*).
export const syncFromConfig = Effect.fnUntraced(function* (cwd: string) {
  const loaded = yield* (yield* ProjectConfig).file.pipe(Effect.provideService(WorkingDir, cwd))
  const root = loaded.path.slice(0, loaded.path.lastIndexOf('/', loaded.path.lastIndexOf('/') - 1)) || '/'
  yield* syncProject(root, loaded.data)
})
