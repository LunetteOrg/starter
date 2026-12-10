// `lntt check tests`, or one of its checks, over the project as read and the lines the diff adds
// from a base. The checks are in ../domain/; `touched`, which may run the tests, is ./touched.ts.

import * as Effect from 'effect/Effect'
import type { CheckOptions } from '../domain/areas.ts'
import { focus } from '../domain/focus.ts'
import { levels } from '../domain/levels.ts'
import type { Result } from '../domain/results.ts'
import { rules } from '../domain/rules.ts'
import { noTestsSection, scopeOf } from '../domain/scope.ts'
import type { Tree } from '../domain/tree.ts'
import { Changes } from '../ports/changes.ts'
import { touched } from './touched.ts'

export const runTests = Effect.fnUntraced(function* (check: string | undefined, options: CheckOptions, tree: Tree) {
  const skipped = noTestsSection(check, options.data)
  if (skipped) return skipped
  const { root, base, attrs } = options
  const added = base === undefined ? null : yield* (yield* Changes).lines(root, base, attrs)
  const s = scopeOf(options.data, tree, added)
  const plain: Record<string, () => Result[]> = {
    levels: () => levels(s),
    focus: () => focus(s),
    rules: () => rules(s),
  }
  if (check === 'touched') return yield* touched(options, s)
  if (check !== undefined) return (plain[check] as () => Result[])()
  return [...levels(s), ...focus(s), ...rules(s), ...(yield* touched(options, s))]
})
