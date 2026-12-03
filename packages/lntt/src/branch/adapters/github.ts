// BranchIssuesGitHub: the BranchIssues port on GitHub, through gh (platform/gh.ts), in the
// repository of the WorkingDir.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { Gh } from '../../platform/gh.ts'
import { BranchIssues } from '../ports/branch-issues.ts'
import { BranchFailed } from '../ports/checkout.ts'

export const BranchIssuesGitHub = Layer.effect(BranchIssues)(
  Effect.gen(function* () {
    const gh = yield* Gh
    return BranchIssues.of({
      read: (number) => gh.issue(number).pipe(Effect.mapError((error) => new BranchFailed({ message: error.message }))),
    })
  }),
)
