// LocalCommitGit: the LocalCommit port on git, over the branch area's BranchBase port, which asks
// GitHub for the open candidate.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { repositoryOf } from '../../branch/domain/base.ts'
import { BranchBase } from '../../branch/ports/branch-base.ts'
import { Git } from '../../platform/git.ts'
import type { Event, EventName, EventOptions } from '../domain/event.ts'
import { CiFailed, LocalCommit } from '../ports/local-commit.ts'

// What git cannot answer is not known: the event reads null, as with no ref.
const unknown = <A, E, R>(read: Effect.Effect<A, E, R>) =>
  read.pipe(Effect.catch(() => Effect.succeed(null as A | null)))

// Changed files from the merge base with `ref` to HEAD.
const changedSince = (ref: string) => unknown(Effect.flatMap(Git, (git) => git.changed(`${ref}...HEAD`)))

// Files changed from the merge base with `branch` to HEAD; null without a local ref.
const changedAgainst = Effect.fnUntraced(function* (branch: string) {
  const ref = yield* unknown(Effect.flatMap(BranchBase, (base) => base.named(branch)))
  return ref ? yield* changedSince(ref) : null
})

const localEvent = Effect.fnUntraced(function* (name: EventName, base: string, options: EventOptions = {}) {
  const git = yield* Git
  const branchBase = yield* BranchBase
  let head = (yield* unknown(git.branch)) ?? 'HEAD'
  // The workflows read the branch's name (the branch check): a candidate checked out
  // detached from origin needs no local branch named after it.
  if (head === 'HEAD' && options.candidatePrefix)
    head = (yield* unknown(branchBase.candidateAtHead(options.candidatePrefix))) ?? head
  const sha = (yield* unknown(git.verify('HEAD'))) ?? ''
  const baseRef = options.baseRef ?? (yield* unknown(branchBase.named(base)))
  let changed = baseRef ? yield* changedSince(baseRef) : null
  // A push of a commit already on the base: the last commit is what it brings.
  if (name === 'push' && changed?.length === 0) changed = yield* changedSince('HEAD^')
  return {
    name,
    base,
    head,
    sha,
    baseRef,
    changed,
    repository: repositoryOf(yield* unknown(git.originUrl)),
    defaultBranch: (yield* unknown(branchBase.repositoryDefault)) ?? 'main',
  } satisfies Event
})

const failed = (error: { message: string }) => new CiFailed({ message: error.message })

export const LocalCommitGit = Layer.effect(LocalCommit)(
  Effect.gen(function* () {
    const git = yield* Git
    const branchBase = yield* BranchBase
    const onGit = <A, E>(effect: Effect.Effect<A, E, Git | BranchBase>) =>
      effect.pipe(Effect.provideService(Git, git), Effect.provideService(BranchBase, branchBase))
    return LocalCommit.of({
      root: Effect.mapError(git.root, failed),
      uncommitted: Effect.mapError(git.status, failed),
      repository: Effect.mapError(git.commonDir, failed),
      base: (event, candidate) =>
        Effect.gen(function* () {
          if (event === 'push') {
            const branch = yield* branchBase.defaultBranch(candidate)
            return { branch, ref: yield* branchBase.remote(branch), warning: null }
          }
          return yield* branchBase.of(candidate, 'head')
        }).pipe(Effect.mapError(failed)),
      event: (name, base, options) => onGit(localEvent(name, base, options)),
      changedAgainst: (branch) => onGit(changedAgainst(branch)),
    })
  }),
)
