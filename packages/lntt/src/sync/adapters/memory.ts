// The sync area's ports in memory, for the specs: Shipped, the skills and the block source given;
// ProjectFiles, a project's files as texts by their path from the root, a folder being the prefix
// of the files it holds. A spec reads `files` after the run.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { Folder } from '../domain/skills.ts'
import { ProjectFiles } from '../ports/project-files.ts'
import { Shipped, SyncFailed } from '../ports/shipped.ts'

// The package: each shared skill by name, with its folder and its SKILL.md; the block's source,
// null for a package without one.
export const ShippedMemory = (state: {
  skills: Record<string, { folder: string; text: string }>
  agentsBlock: string | null
}) =>
  Layer.succeed(Shipped)(
    Shipped.of({
      skills: Effect.sync(() => Object.keys(state.skills).sort()),
      skill: (name) =>
        Effect.suspend(() => {
          const skill = state.skills[name]
          return skill === undefined
            ? Effect.fail(new SyncFailed({ message: `error: no skills/${name}/SKILL.md` }))
            : Effect.succeed(skill)
        }),
      agentsBlock: Effect.suspend(() =>
        state.agentsBlock === null
          ? Effect.fail(new SyncFailed({ message: 'error: no agents/block.md' }))
          : Effect.succeed(state.agentsBlock),
      ),
    }),
  )

// `files`: the project's files by their path from the root, whatever root a call names.
export const ProjectFilesMemory = (files: Map<string, string>) => {
  const under = (dir: string) => [...files.keys()].filter((path) => path.startsWith(`${dir}/`))
  const drop = (path: string) => {
    files.delete(path)
    for (const inner of under(path)) files.delete(inner)
  }
  return Layer.succeed(ProjectFiles)(
    ProjectFiles.of({
      read: (_root, file) => Effect.sync(() => files.get(file) ?? null),
      write: (_root, file, text) => Effect.sync(() => void files.set(file, text)),
      names: (_root, dir) =>
        Effect.sync(() => [...new Set(under(dir).map((path) => path.slice(dir.length + 1).split('/')[0] as string))]),
      folder: (_root, path) =>
        Effect.sync(() => {
          if (files.has(path)) return { names: [path.slice(path.lastIndexOf('/') + 1)], skill: null } satisfies Folder
          const inner = under(path)
          if (inner.length === 0) return null
          const names = [...new Set(inner.map((file) => file.slice(path.length + 1).split('/')[0] as string))]
          return { names, skill: files.get(`${path}/SKILL.md`) ?? null } satisfies Folder
        }),
      holdOnly: (_root, dir, file, text) =>
        Effect.sync(() => {
          drop(dir)
          files.set(`${dir}/${file}`, text)
        }),
      remove: (_root, path) => Effect.sync(() => drop(path)),
    }),
  )
}
