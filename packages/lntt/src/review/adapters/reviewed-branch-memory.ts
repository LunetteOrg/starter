// The branch under review in memory: a history of commits a spec makes step by step, and the base it is
// compared with as given.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { BranchRefs } from '../domain/prune.ts'
import { BranchUnread, type CommitRange, ReviewedBranch } from '../ports/reviewed-branch.ts'

// The top of the working tree, and the directory of its lock.
export const ROOT = '/repo'
export const LOCK_DIR = '/repo/.git'

export type Tree = Record<string, string>

// A history: commits on branches, each a whole tree, with ids c1, c2, … in the order they are made.
export function branchHistory() {
  const commits = new Map<string, { parent: string | null; tree: Tree; subject: string }>()
  const branches = new Map<string, string>()
  let current: string | null = 'main'
  let detached: string | null = null
  let count = 0
  const repo = {
    dirty: '',
    // What each read of a range asked: the operation, the range and the base its attributes come from.
    reads: [] as [string, string, string][],
    // The project's base and the line that says which, or why there is none.
    base: { ref: 'main', said: 'base main: the default branch' } as { ref: string; said: string } | { fails: string },
    // Whether the branch is in its base, and the branches of the clone.
    merged: { merged: null, why: 'no base to compare with' } as { merged: boolean | null; why: string },
    refs: { local: new Map(), remote: new Set(), checkedOut: new Set() } as BranchRefs,
    current: (): string | null => current,
    commit(tree: Tree, subject = 'change') {
      const parent = repo.head()
      const id = `c${++count}`
      commits.set(id, { parent, tree: { ...(parent ? commits.get(parent)?.tree : {}), ...tree }, subject })
      if (current) branches.set(current, id)
      return id
    },
    head: () => (current ? (branches.get(current) ?? null) : detached),
    switch(branch: string, create = false) {
      if (create) branches.set(branch, repo.head() as string)
      current = branch
      detached = null
    },
    detach() {
      detached = repo.head()
      current = null
    },
    ancestors(id: string | null) {
      const seen: string[] = []
      for (let at = id; at; at = commits.get(at)?.parent ?? null) seen.push(at)
      return seen
    },
    tree: (rev: string) =>
      commits.get(rev === 'HEAD' ? (repo.head() as string) : (branches.get(rev) ?? rev))?.tree ?? {},
  }
  const resolve = (rev: string): string | null =>
    rev === 'HEAD' ? repo.head() : (branches.get(rev) ?? (commits.has(rev) ? rev : null))
  const changed = ({ from, to }: CommitRange) => {
    const a = repo.tree(from)
    const b = repo.tree(to)
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((path) => a[path] !== b[path]).sort()
  }
  // `git diff -U0` as touchedLines reads it: one hunk per line that differs.
  const written = ({ from, to }: CommitRange) =>
    changed({ from, to })
      .flatMap((path) => {
        const a = (repo.tree(from)[path] ?? '').split('\n')
        const b = (repo.tree(to)[path] ?? '').split('\n')
        const hunks = b.flatMap((line, i) =>
          a[i] === line ? [] : [`@@ -${i + 1},${a[i] === undefined ? 0 : 1} +${i + 1},1 @@`, `+${line}`],
        )
        return [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, ...hunks]
      })
      .join('\n')
  // A read of a range, noted in `reads`.
  const read =
    <A>(name: string, answer: (range: CommitRange) => A) =>
    (range: CommitRange, base: string) =>
      Effect.sync(() => {
        repo.reads.push([name, `${range.from}..${range.to}`, base])
        return answer(range)
      })
  const unread = (message: string) => Effect.fail(new BranchUnread({ message }))
  const layer = Layer.succeed(ReviewedBranch)(
    ReviewedBranch.of({
      name: Effect.suspend(() => (repo.head() === null ? unread('HEAD names no commit') : Effect.succeed(current))),
      checkedOut: Effect.sync(() => current),
      head: Effect.suspend(() => {
        const head = repo.head()
        return head === null ? unread('HEAD names no commit') : Effect.succeed(head)
      }),
      subject: Effect.sync(() => commits.get(repo.head() ?? '')?.subject ?? ''),
      uncommitted: Effect.sync(() => repo.dirty),
      comparedWith: (given) =>
        Effect.suspend(() => {
          if (given !== undefined)
            return resolve(given) === null
              ? unread(`no ${given} to compare the branch with`)
              : Effect.succeed<{ ref: string; said: string | null }>({ ref: given, said: null })
          return 'fails' in repo.base
            ? unread(repo.base.fails)
            : Effect.succeed<{ ref: string; said: string | null }>(repo.base)
        }),
      forkedFrom: (ref) =>
        Effect.suspend(() => {
          const of = repo.ancestors(resolve(ref))
          const fork = repo.ancestors(repo.head()).find((id) => of.includes(id))
          return fork === undefined ? unread(`no commit in common with ${ref}`) : Effect.succeed(fork)
        }),
      holds: (commit, of) => Effect.sync(() => repo.ancestors(resolve(of)).includes(commit)),
      files: read('files', changed),
      diff: read('diff', written),
      written: read('written', written),
      merged: () => Effect.sync(() => repo.merged),
      refs: Effect.sync(() => repo.refs),
      root: Effect.succeed(ROOT),
      lockDir: Effect.succeed(LOCK_DIR),
    }),
  )
  return Object.assign(repo, { layer })
}
