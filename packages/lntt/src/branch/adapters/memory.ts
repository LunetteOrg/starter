// The branch area's ports in memory, for the specs: a checkout that starts on `branch` with the
// local branches and remote candidates given, and records its renames; the issues given; the
// issue a host links.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { IssueData } from '../domain/convention.ts'
import { BranchIssues } from '../ports/branch-issues.ts'
import { BranchFailed, Checkout } from '../ports/checkout.ts'
import { LinkedIssue } from '../ports/linked-issue.ts'

export interface CheckoutState {
  // The branch checked out; '' for a detached HEAD.
  branch: string
  // The other local branches.
  branches: string[]
  // The candidate's remote branch pointing at HEAD, by prefix.
  candidates: Record<string, string>
  // The renames asked, in order.
  renamed: string[]
}

export const CheckoutMemory = (state: CheckoutState) =>
  Layer.succeed(Checkout)(
    Checkout.of({
      current: Effect.sync(() => state.branch),
      candidateAtHead: (prefix) => Effect.sync(() => state.candidates[prefix] ?? null),
      exists: (name) => Effect.sync(() => name === state.branch || state.branches.includes(name)),
      rename: (name) =>
        Effect.sync(() => {
          state.renamed.push(name)
          state.branch = name
        }),
    }),
  )

// The issues by number; any other is the failure GitHub gives for one it does not have.
export const BranchIssuesMemory = (issues: Record<number, IssueData>) =>
  Layer.succeed(BranchIssues)(
    BranchIssues.of({
      read: (number) => {
        const issue = issues[number]
        return issue
          ? Effect.succeed(issue)
          : Effect.fail(new BranchFailed({ message: `gh api repos/{owner}/{repo}/issues/${number} failed: HTTP 404` }))
      },
    }),
  )

export const LinkedIssueMemory = (issue: number | null) =>
  Layer.succeed(LinkedIssue)(LinkedIssue.of({ issue: Effect.succeed(issue) }))
