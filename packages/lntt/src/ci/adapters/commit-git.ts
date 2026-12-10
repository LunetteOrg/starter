// LocalCommitGit: the LocalCommit port on git, over the base's own lookups, which ask GitHub for the
// open candidate.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { candidateAt, defaultBranch, localRef, projectBase, remoteRef, repositoryDefault } from '../../base/base.ts'
import { repositoryOf } from '../../base/names.ts'
import { Gh } from '../../platform/gh.ts'
import { Git } from '../../platform/git.ts'
import { CiFailed } from '../domain/errors.ts'
import type { Event, EventName, EventOptions } from '../domain/event.ts'
import { LocalCommit } from '../ports/local-commit.ts'

// What git cannot answer is not known: the event reads null, as with no ref.
const unknown = <A, E, R>(read: Effect.Effect<A, E, R>) =>
  read.pipe(Effect.catch(() => Effect.succeed(null as A | null)))

// Changed files from the merge base with `ref` to HEAD.
const changedSince = (ref: string) => unknown(Effect.flatMap(Git, (git) => git.changed(`${ref}...HEAD`)))

// Files changed from the merge base with `branch` to HEAD; null without a local ref.
const changedAgainst = Effect.fnUntraced(function* (branch: string) {
  const ref = yield* unknown(localRef(branch))
  return ref ? yield* changedSince(ref) : null
})

const localEvent = Effect.fnUntraced(function* (name: EventName, base: string, options: EventOptions = {}) {
  const git = yield* Git
  let head = (yield* unknown(git.branch)) ?? 'HEAD'
  // The workflows read the branch's name (the branch check): a candidate checked out
  // detached from origin needs no local branch named after it.
  if (head === 'HEAD' && options.candidatePrefix) head = (yield* unknown(candidateAt(options.candidatePrefix))) ?? head
  const sha = (yield* unknown(git.verify('HEAD'))) ?? ''
  const baseRef = options.baseRef ?? (yield* unknown(localRef(base)))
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
    defaultBranch: (yield* unknown(repositoryDefault)) ?? 'main',
  } satisfies Event
})

const failed = (error: { message: string }) => new CiFailed({ message: error.message })

export const LocalCommitGit = Layer.effect(LocalCommit)(
  Effect.gen(function* () {
    const git = yield* Git
    const gh = yield* Gh
    const onGit = Effect.provideService(Git, git)
    return LocalCommit.of({
      root: Effect.mapError(git.root, failed),
      uncommitted: Effect.mapError(git.status, failed),
      repository: Effect.mapError(git.commonDir, failed),
      base: (event, candidate) =>
        Effect.gen(function* () {
          if (event === 'push') {
            const branch = yield* defaultBranch(candidate)
            return { branch, ref: yield* remoteRef(branch), warning: null }
          }
          return yield* projectBase(candidate, 'head')
        }).pipe(Effect.mapError(failed), onGit, Effect.provideService(Gh, gh)),
      event: (name, base, options) => onGit(localEvent(name, base, options)),
      changedAgainst: (branch) => onGit(changedAgainst(branch)),
    })
  }),
)
