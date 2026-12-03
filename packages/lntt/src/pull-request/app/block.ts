// `lntt pr block`: the empty retrospective block of the project's configuration (none: the
// defaults), for the pull request template and the retrospective skill. It asks only for
// ProjectConfig and Effect's Console.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { ProjectConfig } from '../../config/ports/project-config.ts'
import { retrospectiveBlock, retrospectiveRules } from '../domain/retrospective.ts'

export const printBlock = Effect.gen(function* () {
  const text = retrospectiveBlock(retrospectiveRules(yield* (yield* ProjectConfig).data))
  yield* Console.log(text.replace(/\n$/, ''))
})
