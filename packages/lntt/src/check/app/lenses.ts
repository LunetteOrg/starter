// The areas of lntt check a lens of lntt review is named after, over one reading of the project:
// what the Checks port answers (../ports/checks.ts). No test runs.

import * as Effect from 'effect/Effect'
import type { Area } from '../domain/areas.ts'
import { formatJson } from '../domain/results.ts'
import type { LensOptions } from '../ports/checks.ts'
import { runArea } from './area.ts'
import { projectTree } from './project.ts'

export const lensResults = Effect.fnUntraced(function* (areas: Area[], options: LensOptions) {
  const tree = yield* Effect.cached(projectTree(options.root, [], options.attrs))
  const out: Record<string, string> = {}
  for (const area of areas) out[area] = formatJson(yield* runArea(area, {}, { ...options, coverage: false }, tree))
  return out
})
