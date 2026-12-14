// The branch area's ports in memory, for the specs: a checkout that starts on `branch` with the
// local branches and remote candidates given, and records its renames; the issues given; the
// issue a host links; the bases given.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { Base, BaseFor, CandidateRules } from '../domain/base.ts'
import type { IssueData } from '../domain/convention.ts'
import { BaseError, BranchBase } from '../ports/branch-base.ts'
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

export interface BranchBaseState {
  // The base of each kind of branch; a kind with none is a BaseError.
  bases: Partial<Record<BaseFor, Base>>
  // The branches the clone has, as git names them (`origin/main`, `feat/1/x`).
  refs: string[]
  // The branch origin/HEAD points at.
  repositoryDefault: string
  // The candidate pointing at HEAD, by prefix.
  candidates: Record<string, string>
  // The bases asked, in order: the project's delivery.candidate and the kind.
  asked: { candidate: CandidateRules | null; kind: BaseFor }[]
}

// The bases given: the ref of a branch is its origin/ copy when the clone has it, else the branch.
export const BranchBaseMemory = (state: BranchBaseState) => {
  const has = (ref: string) => state.refs.includes(ref)
  const missing = (message: string) => Effect.fail(new BaseError({ message }))
  return Layer.succeed(BranchBase)(
    BranchBase.of({
      of: (candidate, kind) =>
        Effect.suspend(() => {
          state.asked.push({ candidate, kind })
          const base = state.bases[kind]
          return base ? Effect.succeed(base) : missing(`no base for a ${kind} branch`)
        }),
      named: (branch) => Effect.sync(() => [`origin/${branch}`, branch].find(has) ?? null),
      remote: (branch) =>
        has(`origin/${branch}`)
          ? Effect.succeed(`origin/${branch}`)
          : missing(`no origin/${branch} in this clone: run git fetch origin, or give --base`),
      defaultBranch: (candidate) => Effect.succeed(candidate?.base ?? state.repositoryDefault),
      repositoryDefault: Effect.sync(() => state.repositoryDefault),
      candidateAtHead: (prefix) => Effect.sync(() => state.candidates[prefix] ?? null),
    }),
  )
}
