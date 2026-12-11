// The branch under review in git, compared with the base every lntt command resolves
// (../../base/base.ts), which may ask GitHub for the open candidate.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { BaseError, localRef, projectBase } from '../../base/base.ts'
import { candidateRules } from '../../base/names.ts'
import { ProjectConfig } from '../../config/ports/project-config.ts'
import { Gh } from '../../platform/gh.ts'
import { Git } from '../../platform/git.ts'
import type { BranchRefs } from '../domain/prune.ts'
import { BranchUnread, type CommitRange, ReviewedBranch } from '../ports/reviewed-branch.ts'

const asked = <A, R>(effect: Effect.Effect<A, { readonly message: string }, R>) =>
  Effect.mapError(effect, ({ message }) => new BranchUnread({ message }))

// The branches of `git for-each-ref`, each with its upstream's track, and the ones of
// `git worktree list --porcelain`.
export function parseRefs(forEachRef: string, worktrees: string): BranchRefs {
  const local = new Map<string, boolean>()
  const remote = new Set<string>()
  for (const line of forEachRef.split('\n').filter(Boolean)) {
    const [ref = '', track = ''] = line.split('\t')
    if (ref.startsWith('refs/heads/')) local.set(ref.slice('refs/heads/'.length), track.includes('gone'))
    // refs/remotes/<remote>/<branch>
    else if (ref.startsWith('refs/remotes/')) {
      const branch = ref.split('/').slice(3).join('/')
      if (branch !== '' && branch !== 'HEAD') remote.add(branch)
    }
  }
  const checkedOut = new Set(
    worktrees
      .split('\n')
      .filter((l) => l.startsWith('branch refs/heads/'))
      .map((l) => l.slice('branch refs/heads/'.length)),
  )
  return { local, remote, checkedOut }
}

export const ReviewedBranchGit = Layer.effect(ReviewedBranch)(
  Effect.gen(function* () {
    const git = yield* Git
    const gh = yield* Gh
    const config = yield* ProjectConfig
    const over = <A, E>(effect: Effect.Effect<A, E, Git | Gh>) =>
      effect.pipe(Effect.provideService(Git, git), Effect.provideService(Gh, gh))
    const base = Effect.flatMap(config.data, (data) => over(projectBase(candidateRules(data), 'head')))
    const range = ({ from, to }: CommitRange) => `${from}..${to}`
    const commit = (rev: string) => git.verify(`${rev}^{commit}`).pipe(Effect.orElseSucceed(() => null))

    return ReviewedBranch.of({
      name: asked(Effect.map(git.branch, (branch) => (branch === 'HEAD' ? null : branch))),
      checkedOut: asked(Effect.map(git.current, (branch) => branch || null)),
      head: asked(git.short('HEAD')),
      subject: asked(git.subject('HEAD')),
      uncommitted: asked(git.status),
      comparedWith: (given) =>
        asked(
          Effect.gen(function* () {
            if (given === undefined) {
              const found = yield* base
              return { ref: found.ref, said: found.warning ?? `base ${found.reason}` }
            }
            const ref = yield* over(localRef(given))
            if (ref === null) {
              return yield* new BaseError({
                message: `no ${given} or origin/${given} to compare the branch with: run git fetch origin, or check --base`,
              })
            }
            return { ref, said: null }
          }),
        ),
      forkedFrom: (ref) => asked(Effect.flatMap(git.mergeBase('HEAD', ref), git.short)),
      holds: (commit, of) => asked(git.isAncestor(commit, of)),
      files: (commits, attrs) => asked(git.changed(range(commits), attrs)),
      diff: (commits, attrs) => asked(git.diff(range(commits), attrs)),
      written: (commits, attrs) => asked(git.written(range(commits), attrs)),
      merged: (branch, head) =>
        asked(
          Effect.gen(function* () {
            // A configuration that cannot be read is the caller's failure, not a base that is missing.
            yield* config.data
            const found = yield* Effect.result(base)
            if (found._tag === 'Failure') {
              const said = String(found.failure.message).split('\n')[0]
              return { merged: null, why: `no base to compare with (${said})` }
            }
            if (found.success.warning) return { merged: null, why: found.success.warning }
            const { ref } = found.success
            if ((yield* commit(ref)) === null)
              return { merged: null, why: `no base to compare with (${ref} is no commit)` }
            const tip = (yield* commit(`refs/heads/${branch}`)) ?? head
            if (!tip) return { merged: null, why: `no commit of ${branch} to compare with ${ref}` }
            return (yield* git.isAncestor(tip, ref))
              ? { merged: true, why: `in ${ref}` }
              : { merged: false, why: `not in ${ref}` }
          }),
        ),
      refs: asked(
        Effect.gen(function* () {
          return parseRefs(yield* git.branchRefs, yield* git.worktrees(yield* git.gitDir))
        }),
      ),
      root: asked(git.root),
      lockDir: asked(git.gitDir),
    })
  }),
)
