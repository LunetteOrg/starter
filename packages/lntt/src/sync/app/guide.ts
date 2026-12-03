// `lntt guide`: the shared skills, one per line; with a name, the guide of that skill, as it is
// written. It asks only for the Shipped port.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { guideText } from '../domain/skills.ts'
import { Shipped, SyncFailed } from '../ports/shipped.ts'

export const printGuide = Effect.fnUntraced(function* (name: string | undefined) {
  const shipped = yield* Shipped
  const skills = yield* shipped.skills
  if (name === undefined) {
    for (const skill of skills) yield* Console.log(skill)
    return
  }
  if (!skills.includes(name)) {
    return yield* new SyncFailed({ message: `no skill ${name}; the skills are ${skills.join(', ')}` })
  }
  const { folder, text } = yield* shipped.skill(name)
  // The guide as it is written, its last newline included.
  yield* Console.log(guideText(name, folder, text).replace(/\n$/, ''))
})
