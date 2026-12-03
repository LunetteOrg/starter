// `lntt branch name`: the name an issue's branch gets (its type, its number, a slug of its title,
// each overridable), or the name of work without an issue; a name the convention refuses is a
// BranchFailed that says what to give.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { branchName, branchRules, checkBranch, nameFromIssue } from '../domain/convention.ts'
import { BranchIssues } from '../ports/branch-issues.ts'
import { BranchFailed } from '../ports/checkout.ts'
import { configured } from './configured.ts'

// `issue` null: work without an issue, which `type` and `slug` both name.
export interface NameAsked {
  readonly issue: number | null
  readonly type?: string
  readonly slug?: string
}

export const printName = Effect.fnUntraced(function* (asked: NameAsked) {
  const overrides = {
    ...(asked.type ? { type: asked.type } : {}),
    ...(asked.slug ? { slug: asked.slug } : {}),
  }
  const name =
    asked.issue === null
      ? branchName(asked.type as string, null, asked.slug as string)
      : nameFromIssue(asked.issue, overrides, yield* (yield* BranchIssues).read(asked.issue))
  const check = checkBranch(name, branchRules(yield* configured))
  if (!check.ok) {
    return yield* new BranchFailed({ message: `${name} is not a valid name: ${check.reason}; give --slug (or --type)` })
  }
  yield* Console.log(name)
})
