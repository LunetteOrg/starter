// `lntt check cite <path:line>...`: what is on each line of the project's files. A path no file
// answers for (missing, a folder, outside the project, one that cannot be read) is no file.

import * as Effect from 'effect/Effect'
import * as Path from 'effect/Path'
import { ANCHOR_LINE, citeResult, citeTarget, citeText } from '../domain/cite.ts'
import type { Result } from '../domain/results.ts'
import { ProjectTree } from '../ports/project-tree.ts'

export const cite = Effect.fnUntraced(function* (root: string, anchors: string[]) {
  const path = yield* Path.Path
  const project = yield* ProjectTree
  const results: Result[] = []
  for (const anchor of anchors) {
    const [, file, line] = ANCHOR_LINE.exec(anchor) as unknown as [string, string, string]
    const target = citeTarget(path, root, file, Number(line))
    const text =
      target.file === null
        ? null
        : yield* project.text(root, path.relative(root, target.file)).pipe(Effect.orElseSucceed(() => null))
    results.push(citeResult(file, Number(line), citeText(text, target.at)))
  }
  return results
})
