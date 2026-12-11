// The files the reviewers read, in memory: the paths of the repository with their texts, read on each
// call.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { citeTarget, citeText } from '../../check/domain/cite.ts'
import { ReviewedTree, TreeUnread } from '../ports/reviewed-tree.ts'

export const ReviewedTreeMemory = (files: () => Record<string, string>) =>
  Layer.effect(ReviewedTree)(
    Effect.map(Path.Path, (path) =>
      ReviewedTree.of({
        brief: (brief) =>
          Effect.suspend(() => {
            const text = files()[brief]
            return text === undefined
              ? Effect.fail(new TreeUnread({ message: `${brief} cannot be read` }))
              : Effect.succeed(text)
          }),
        cite: (anchor, line) =>
          Effect.sync(() => {
            const { file, at } = citeTarget(path, '/', anchor, line)
            return citeText(file === null ? null : (files()[file.slice(1)] ?? null), at)
          }),
      }),
    ),
  ).pipe(Layer.provide(Path.layer))
