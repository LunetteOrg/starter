// One area of lntt check, or one of its checks: `structure`, `board-refs` and `numbers` for the
// decisions, `levels`, `focus`, `rules` and `touched` for the tests.

import * as Effect from 'effect/Effect'
import type { Area, CheckOptions } from '../domain/areas.ts'
import type { RetroText } from '../domain/body.ts'
import { NO_RECORDING } from '../domain/decisions.ts'
import { noTestsSection } from '../domain/scope.ts'
import type { Tree } from '../domain/tree.ts'
import type { CheckFailed } from '../ports/project-tree.ts'
import { bodyArea } from './body.ts'
import { checkDecisions, decisionBoardRefs, decisionFigures } from './decisions.ts'
import { agentsMdArea, pluginArea, skillsArea, workflowsArea } from './synced.ts'
import { runTests } from './tests.ts'

// What a command names of an area: one of its checks, the files a check of the decisions takes, the
// body read for `body`.
export interface AreaRequest {
  check?: string
  files?: string[]
  body?: RetroText
}

// `tree` reads the project once, when an area needs it.
export const runArea = Effect.fnUntraced(function* <R>(
  area: Area,
  { check, files = [], body }: AreaRequest,
  options: CheckOptions,
  tree: Effect.Effect<Tree, CheckFailed, R>,
) {
  if (area === 'agents-md') return yield* agentsMdArea(options.root)
  if (area === 'skills') return yield* skillsArea(options.root)
  if (area === 'plugin') return yield* pluginArea(options.root)
  if (area === 'workflows') return yield* workflowsArea(options.root, options.data)
  if (area === 'body') return yield* bodyArea(check, options, body)
  // What runs without the project's files says so before they are read: a project that is no git
  // repository is checked for what needs none.
  if (area === 'tests') return noTestsSection(check, options.data) ?? (yield* runTests(check, options, yield* tree))
  if (options.data.recording === undefined) return [NO_RECORDING]
  if (check === 'numbers') return yield* decisionFigures(options, yield* tree, files)
  if (check === 'board-refs') return yield* decisionBoardRefs(options, yield* tree, files)
  return yield* checkDecisions(options, yield* tree, { figures: check === undefined })
})
