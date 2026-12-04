// The files a check reads: tracked or new and not ignored, relative to the root, less those of a
// nested project (a folder with a configuration of its own, a template) and of the stubs of the
// shared skills (checked by the skills area), whose own check they are. Listed by Git, read once
// into a Tree (src/check/tree.ts).

import * as Effect from 'effect/Effect'
import { Git } from '../platform/git.ts'
import { stubFolders } from '../sync/app/read.ts'
import { CheckFailed } from './areas.ts'
import { synced } from './synced.ts'
import { readTree } from './tree.ts'

// The files of git's listing a check reads, sorted: what is below a nested project or a stub
// folder is left out.
export function keptFiles(listed: string[], stubs: string[]): string[] {
  const nested = [
    ...new Set(
      listed
        .map((f) => /^(.+)\/\.agents\/config\.(?:jsonc|yml)$/.exec(f)?.[1])
        .filter((dir): dir is string => dir !== undefined),
    ),
  ]
  const skip = [...nested, ...stubs]
  return [...new Set(listed)].filter((f) => !skip.some((dir) => f.startsWith(`${dir}/`))).sort()
}

// The project's files as git lists them, before the working tree is looked at; with `attrs`, the
// vendored paths as the tree of `attrs` marks them (the base of a comparison).
export const listedFiles = Effect.fnUntraced(function* (root: string, attrs?: string) {
  const listed = yield* (yield* Git).listFiles(root, attrs === undefined ? {} : { attrs }).pipe(
    Effect.mapError(
      (error) =>
        new CheckFailed({
          message:
            attrs === undefined
              ? `git cannot list the files of ${root}: lntt check reads a git repository`
              : `git cannot list the files of ${root} with the attributes of ${attrs} (a ref of this repository, read by git 2.40 or later): ${error.output.trim().split('\n')[0]}`,
        }),
    ),
  )
  return keptFiles(listed, yield* synced(stubFolders(root)))
})

// The project read: its files, and `also`, the paths a command names besides them.
export const projectTree = Effect.fnUntraced(function* (root: string, also: string[] = [], attrs?: string) {
  return yield* readTree(root, yield* listedFiles(root, attrs), also)
})
