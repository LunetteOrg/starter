// The files as the reviewers read them, in the working tree.

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { citeTarget, citeText } from '../../check/domain/cite.ts'
import { Git } from '../../platform/git.ts'
import { ReviewedTree, TreeUnread } from '../ports/reviewed-tree.ts'

const asked = <A>(effect: Effect.Effect<A, { readonly message: string }>) =>
  Effect.mapError(effect, ({ message }) => new TreeUnread({ message }))

export const ReviewedTreeFs = Layer.effect(ReviewedTree)(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const root = yield* Effect.cached((yield* Git).root)
    return ReviewedTree.of({
      brief: (brief) => asked(Effect.flatMap(root, (top) => fs.readFileString(path.join(top, brief)))),
      // A path no file answers for (missing, a directory, a component that is a file, one it may not
      // read) is no file, as lntt check cite says it.
      cite: (anchor, line) =>
        asked(
          Effect.gen(function* () {
            const { file, at } = citeTarget(path, yield* root, anchor, line)
            const isFile =
              file !== null &&
              (yield* fs.stat(file).pipe(
                Effect.map((info) => info.type === 'File'),
                Effect.orElseSucceed(() => false),
              ))
            if (!isFile) return citeText(null, at)
            return citeText(at === null ? '' : yield* fs.readFileString(file), at)
          }),
        ),
    })
  }),
)
