// The project as the checks read it: its files as the project lists them, less those whose own
// check they are (../domain/kept-files.ts), read once into a tree.

import * as Effect from 'effect/Effect'
import { stubFolders } from '../../sync/app/read.ts'
import { keptFiles } from '../domain/kept-files.ts'
import { ProjectTree } from '../ports/project-tree.ts'
import { synced } from './synced.ts'

// `also`: the paths a command names besides the project's files; `attrs`: the ref whose
// .gitattributes mark the vendored paths.
export const projectTree = Effect.fnUntraced(function* (root: string, also: string[] = [], attrs?: string) {
  const project = yield* ProjectTree
  const listed = yield* project.list(root, attrs)
  return yield* project.read(root, keptFiles(listed, yield* synced(stubFolders(root))), also)
})
