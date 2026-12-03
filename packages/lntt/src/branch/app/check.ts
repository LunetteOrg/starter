// `lntt branch check`: whether a branch follows the convention. The branch named, else the one
// checked out (on a detached HEAD, the candidate pointing at it), or in the pre-push hook every
// branch the push creates or updates, read from the lines git gives it on stdin. Each branch that
// does not is a line saying the name to rename it to; any is a BranchFailed.

import * as Effect from 'effect/Effect'
import { Stdin } from '../../ports/stdin.ts'
import { branchRules, CANDIDATE_PREFIX, checkBranch, pushedBranches } from '../domain/convention.ts'
import { BranchFailed, Checkout } from '../ports/checkout.ts'
import { configured } from './configured.ts'

// `branch`: the one to check; `prePush`: the branches git gives the pre-push hook on stdin.
export interface CheckAsked {
  readonly branch?: string
  readonly prePush?: boolean
}

// The branch checked out; on a detached HEAD, the candidate whose origin/ ref points at it
// (delivery.candidate.prefix, else CANDIDATE_PREFIX as in branchRules), so a candidate's head is
// checked without a local branch named after it.
const currentBranch = Effect.fnUntraced(function* (data: Record<string, unknown>) {
  const checkout = yield* Checkout
  const current = yield* checkout.current
  if (current !== '') return current
  const delivery = data.delivery as { candidate?: { prefix?: string } } | undefined
  const prefix = delivery?.candidate?.prefix ?? CANDIDATE_PREFIX
  const candidate = yield* checkout.candidateAtHead(prefix)
  if (candidate === null) {
    return yield* new BranchFailed({
      message: `HEAD is detached and no origin/${prefix}<n> points at it: switch to a branch, or give --branch`,
    })
  }
  return candidate
})

// What git gave the pre-push hook on stdin; a stdin that cannot be read is a BranchFailed.
const pushedOnStdin = Effect.flatMap(Stdin, (stdin) => stdin.read).pipe(
  Effect.mapError((error) => new BranchFailed({ message: `cannot read the pushed refs from stdin: ${error.message}` })),
)

export const checkBranches = Effect.fnUntraced(function* (asked: CheckAsked) {
  const data = yield* configured
  const rules = branchRules(data)
  const branches = asked.prePush ? pushedBranches(yield* pushedOnStdin) : [asked.branch || (yield* currentBranch(data))]
  const wrong: string[] = []
  for (const branch of branches) {
    const result = checkBranch(branch, rules)
    if (result.ok) continue
    const fix = result.expected
      ? `rename it: git branch -m ${result.expected}`
      : 'rename it to the name pnpm exec lntt branch name --issue <n> prints'
    wrong.push(`${branch} does not follow type/issue/slug: ${result.reason}; ${fix}`)
  }
  // One line per branch, each labelled as the command labels the first (../cli/branch.ts).
  if (wrong.length > 0) return yield* new BranchFailed({ message: wrong.join('\nlntt branch: ') })
})
