// What `lntt sync` writes, read back: the managed block of AGENTS.md, the stubs of the shared
// skills, the entries of .claude/settings.json and the synced lines of the workflows, as `lntt
// check`'s areas read them (src/check/app/synced.ts, src/check/app/project.ts). It asks only for ports:
// Shipped and ProjectFiles.

import * as Effect from 'effect/Effect'
import { holdsManagedBlock, managedBlock } from '../domain/agents-file.ts'
import { syncedLines, WORKFLOWS, type Workflow, workflowFiles } from '../domain/automated.ts'
import { SETTINGS, settingsEntries } from '../domain/claude-settings.ts'
import { type Folder, type InstalledSkill, SKILL_DIRS, skillState, stub, stubNames } from '../domain/skills.ts'
import { ProjectFiles } from '../ports/project-files.ts'
import { Shipped, SyncFailed } from '../ports/shipped.ts'

// AGENTS.md sits next to `.agents/`, at the project root.
export const AGENTS_FILE = 'AGENTS.md'

// The block, from the package's agents/block.md.
export const block = Effect.flatMap(Shipped, (shipped) => Effect.map(shipped.agentsBlock, managedBlock))

// The stub lntt sync writes for a shared skill.
export const stubOf = Effect.fnUntraced(function* (name: string) {
  const written = stub(name, (yield* (yield* Shipped).skill(name)).text)
  if (written === null)
    return yield* new SyncFailed({ message: `skills/${name}/SKILL.md of @lntt/lntt has no frontmatter` })
  return written
})

// What a skill directory holds, by name, a file as a folder that holds itself; nothing when
// there is no directory.
export const foldersIn = Effect.fnUntraced(function* (root: string, dir: string) {
  const files = yield* ProjectFiles
  const folders = new Map<string, Folder | null>()
  for (const name of yield* files.names(root, dir)) folders.set(name, yield* files.folder(root, `${dir}/${name}`))
  return folders
})

// Whether AGENTS.md holds the block as the package writes it now.
export const agentsBlockHeld = Effect.fnUntraced(function* (root: string) {
  return holdsManagedBlock(yield* (yield* ProjectFiles).read(root, AGENTS_FILE), yield* block)
})

// Each shared skill in each directory, in that order, then each stub naming a skill the
// package does not have.
export const installedSkills = Effect.fnUntraced(function* (root: string) {
  const names = yield* (yield* Shipped).skills
  const installed: InstalledSkill[] = []
  const unknown: InstalledSkill[] = []
  for (const dir of SKILL_DIRS) {
    const folders = yield* foldersIn(root, dir)
    for (const name of names) {
      installed.push({ path: `${dir}/${name}`, state: skillState(folders.get(name) ?? null, yield* stubOf(name)) })
    }
    for (const name of stubNames(folders).filter((n) => !names.includes(n))) {
      unknown.push({ path: `${dir}/${name}`, state: 'unknown' })
    }
  }
  return [...installed, ...unknown]
})

// Every stub folder of the project, relative to its root: written by lntt sync and checked by
// the skills area, never by the project's other checks.
export const stubFolders = Effect.fnUntraced(function* (root: string) {
  const found: string[] = []
  for (const dir of SKILL_DIRS) {
    for (const name of stubNames(yield* foldersIn(root, dir))) found.push(`${dir}/${name}`)
  }
  return found
})

export const settingsOf = Effect.fnUntraced(function* (root: string) {
  return settingsEntries(yield* (yield* ProjectFiles).read(root, SETTINGS))
})

// The workflow files of the project; none without the directory.
export const workflowsOf = Effect.fnUntraced(function* (root: string) {
  const files = yield* ProjectFiles
  const workflows: Workflow[] = []
  for (const file of workflowFiles(yield* files.names(root, WORKFLOWS))) {
    const text = yield* files.read(root, file)
    if (text !== null) workflows.push({ path: file, text })
  }
  return workflows
})

// The lines lntt sync writes in the workflows, each in step with the configuration or not.
export const workflowLines = Effect.fnUntraced(function* (root: string, data: Record<string, unknown>) {
  return syncedLines(yield* workflowsOf(root), data)
})
