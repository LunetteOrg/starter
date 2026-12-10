// `lntt check decisions`: the decision logs of the project as read, and what the branch changes of
// them from a base. The checks are ../domain/decisions.ts.

import * as Effect from 'effect/Effect'
import * as Path from 'effect/Path'
import { WorkingDir } from '../../ports/working-dir.ts'
import type { CheckOptions } from '../domain/areas.ts'
import { boardRefsResults, figuresOf, NO_RECORDING, structureResults, touchedFigures } from '../domain/decisions.ts'
import type { Tree } from '../domain/tree.ts'
import { Changes } from '../ports/changes.ts'

// The files the branch changes from the base; null with no base, or when they cannot be told.
const changed = Effect.fnUntraced(function* ({ root, base, attrs }: CheckOptions) {
  return base === undefined ? null : yield* (yield* Changes).files(root, base, attrs)
})

// The structure of every log; `figures`: with a base, the figures of the records it touches too.
export const checkDecisions = Effect.fnUntraced(function* (
  options: CheckOptions,
  tree: Tree,
  figures: { figures: boolean },
) {
  if (options.data.recording === undefined) return [NO_RECORDING]
  return structureResults(yield* Path.Path, options, tree, yield* changed(options), figures)
})

// `lntt check decisions numbers [<file>...]`: the figures of the files given (read into the tree
// besides the project's), else of the records the diff from the base touches.
export const decisionFigures = Effect.fnUntraced(function* (options: CheckOptions, tree: Tree, paths: string[]) {
  if (paths.length > 0) return figuresOf(tree, paths)
  if (options.data.recording === undefined) return [NO_RECORDING]
  return touchedFigures(yield* Path.Path, options, tree, yield* changed(options))
})

// `lntt check decisions board-refs [<file>...]`: the board references of the files given, which a
// shell names from the WorkingDir, else of every log that forbids them.
export const decisionBoardRefs = Effect.fnUntraced(function* (options: CheckOptions, tree: Tree, files: string[]) {
  const path = yield* Path.Path
  const cwd = yield* WorkingDir
  const given = files.map((file) => path.relative(options.root, path.resolve(cwd, file)))
  return boardRefsResults(path, options, tree, given)
})
