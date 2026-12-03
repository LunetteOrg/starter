// `lntt branch rename`: the current branch renamed to the convention, from the name a tool gave it
// or, failing that, from the issue the host linked to the worktree. It never fails on a name it
// cannot fix: it runs in a worktree's setup, where that is said, not fatal; CI and the pre-push
// hook stop the branch if it stays wrong.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { type BranchRules, branchRules, checkBranch, fromToolName, nameFromIssue } from '../domain/convention.ts'
import { BranchIssues } from '../ports/branch-issues.ts'
import { Checkout } from '../ports/checkout.ts'
import { LinkedIssue } from '../ports/linked-issue.ts'
import { configured } from './configured.ts'

const say = (line: string) => Console.error(`lntt branch: ${line}`)

// The name to rename to: read back from the name a tool gave, else built from the linked issue.
// Null when neither gives one; an issue that cannot be read is said.
const target = Effect.fnUntraced(function* (current: string, rules: BranchRules) {
  const fromTool = fromToolName(current, rules)
  if (fromTool) return fromTool
  const issue = yield* (yield* LinkedIssue).issue
  if (issue === null) return null
  return yield* (yield* BranchIssues).read(issue).pipe(
    Effect.map((data) => nameFromIssue(issue, {}, data)),
    Effect.catchTag('BranchFailed', (error) =>
      Effect.as(say(`could not read issue #${issue}: ${error.message}`), null),
    ),
  )
})

export const renameBranch = Effect.gen(function* () {
  const checkout = yield* Checkout
  const current = yield* checkout.current
  if (current === '') return yield* say('HEAD is detached; nothing to rename')
  const rules = branchRules(yield* configured)
  if (checkBranch(current, rules).ok) return
  const next = yield* target(current, rules)
  if (next === null) {
    return yield* say(
      `${current} does not follow type/issue/slug and holds nothing to rebuild it from; ` +
        'rename it with git branch -m "$(pnpm exec lntt branch name --issue <n>)"',
    )
  }
  const valid = checkBranch(next, rules)
  if (!valid.ok)
    return yield* say(`${next}, built from the issue, is not a valid name: ${valid.reason}; ${current} stays`)
  if (yield* checkout.exists(next)) return yield* say(`${next} already exists; ${current} stays as it is`)
  yield* checkout.rename(next)
  yield* Console.log(`${current} → ${next}`)
})
