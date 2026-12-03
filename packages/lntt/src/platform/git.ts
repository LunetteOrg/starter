// Git, shared across areas (docs/adr/lntt-architecture.md#an-area-and-its-folders): the operations
// lntt's modules on Effect ask of the repository of the WorkingDir, each a typed Effect. The live
// layer runs git through platform/process.ts, in the WorkingDir read on each call; Git.memory
// answers from a record, for a spec. An area's adapters reach git here; its use cases reach it
// through the area's own ports.

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { ChildProcessSpawner } from 'effect/process'
import { run as runProcess } from './process.ts'

// git exited non-zero, or could not start: the command and what it said. `code` is the exit code
// git gave; a git that could not start has none. `git merge-base` answers exit 1 with no output for
// histories with nothing in common, and 128 for a revision it does not know: `code` tells them apart.
export class GitError extends Data.TaggedError('GitError')<{
  args: readonly string[]
  output: string
  code?: number
}> {
  get message() {
    return `git ${this.args.join(' ')} failed${this.output ? `: ${this.output}` : ''}`
  }
}

type Run<A> = Effect.Effect<A, GitError>

export interface GitOperations extends FollowOperations {
  // `git status --porcelain`: '' for a clean tree.
  readonly status: Run<string>
  // The branch HEAD names, 'HEAD' when it is detached.
  readonly branch: Run<string>
  // `git branch --show-current`: '' when HEAD is detached.
  readonly current: Run<string>
  // The object a revision names (`git rev-parse --verify --quiet`), null when it names none.
  readonly verify: (rev: string) => Run<string | null>
  // The branch origin/HEAD points at, as `origin/<branch>`; null when origin has no HEAD.
  readonly originHead: Run<string | null>
  // The refs under `pattern` that point at `rev`, full names (`refs/remotes/origin/candidate/13`).
  readonly pointingAt: (rev: string, pattern: string) => Run<string[]>
  // The URL of the origin remote, '' when there is none.
  readonly originUrl: Run<string>
  // The remotes gh resolves the repository from: the url and gh-resolved lines of the git config,
  // '' when there is none, null when git answers anything else (outside a repository).
  readonly remotes: Run<string | null>
  // Renames the branch HEAD is on.
  readonly renameBranch: (name: string) => Run<void>
  // The short hash of a revision.
  readonly short: (rev: string) => Run<string>
  // The subject of a revision's commit.
  readonly subject: (rev: string) => Run<string>
  // The top of the working tree, the worktree's git directory, the clone's common one.
  readonly root: Run<string>
  readonly gitDir: Run<string>
  readonly commonDir: Run<string>
  readonly mergeBase: (a: string, b: string) => Run<string>
  // Whether `a` is an ancestor of `b`: false for any exit of git but 0 (a commit git no longer
  // knows too); a GitError only when git does not start.
  readonly isAncestor: (a: string, b: string) => Run<boolean>
  // The files a range changes, and its diff. Here and in what lntt check reads below, a file inside
  // a folder that .gitattributes marks linguist-vendored is left out: it is not the project's. The
  // attributes are read from `attrs`, the base of the comparison, when given, else from the working
  // tree (docs/adr/review-agents.md, the vendored paths).
  readonly changed: (range: string, attrs?: string) => Run<string[]>
  readonly diff: (range: string, attrs?: string) => Run<string>
  // The lines a range writes, with no context, prefixes a/ and b/ and the paths from the root
  // whatever diff.noprefix, diff.relative or core.quotePath the user set.
  readonly written: (range: string, attrs?: string) => Run<string>
  // `git worktree list --porcelain` of the repository whose git directory is `gitDir`.
  readonly worktrees: (gitDir: string) => Run<string>
  // The local and remote-tracking branches, one `<ref>\t<upstream track>` line each (`[gone]` for a
  // local branch whose upstream is gone).
  readonly branchRefs: Run<string>

  // What lntt check reads, in `dir` (`git -C <dir>`): the project's root, below the top of the
  // working tree when the project is nested.
  // The files tracked or new and not ignored, relative to `dir`; with `others`, only the new ones.
  readonly listFiles: (dir: string, options?: { others?: boolean; attrs?: string }) => Run<string[]>
  // The directories git ignores that are left whole, each ending in `/`.
  readonly ignoredDirectories: (dir: string) => Run<string[]>
  // The lines the working tree adds from `base`, with no context, the paths relative to `dir`; the
  // attributes read from `attrs`, else from `base`.
  readonly addedFrom: (dir: string, base: string, attrs?: string) => Run<string>
  // `git diff --name-status -M <range>`, the paths unquoted; null when the range does not resolve.
  readonly nameStatus: (dir: string, range: string, attrs?: string) => Run<string | null>
  // The tracked files the working tree changes from HEAD, staged or not, deletions included.
  readonly changedFromHead: (dir: string) => Run<string[]>
  // The top of the working tree `dir` is in.
  readonly topOf: (dir: string) => Run<string>
  // `git rev-parse --absolute-git-dir` in `dir`.
  readonly gitDirOf: (dir: string) => Run<string>
  // A detached worktree at `path` of HEAD, or of `rev` (with no hooks when `hooks` is false), its
  // removal, and the prune of those whose folder is gone.
  readonly addWorktree: (dir: string, path: string, options?: { rev?: string; hooks?: boolean }) => Run<void>
  readonly removeWorktree: (dir: string, path: string) => Run<void>
  readonly pruneWorktrees: (dir: string) => Run<void>
}

export class Git extends Context.Service<Git, GitOperations>()('@lntt/lntt/git/Git') {
  // A repository in memory: each operation answers from `answers`, and one not given fails as
  // git would on a repository that lacks it.
  static memory(answers: Partial<GitOperations>) {
    const missing = (name: string) => Effect.fail(new GitError({ args: [name], output: 'not in this repository' }))
    const fn = (name: string) => () => missing(name)
    return Layer.succeed(Git)(
      Git.of({
        ...(Object.fromEntries(
          FOLLOW_OPERATIONS.map((name) => [name, name === 'isShallow' ? missing(name) : fn(name)]),
        ) as unknown as FollowOperations),
        status: missing('status'),
        branch: missing('branch'),
        current: missing('current'),
        verify: fn('verify'),
        originHead: missing('originHead'),
        pointingAt: fn('pointingAt'),
        originUrl: missing('originUrl'),
        remotes: missing('remotes'),
        renameBranch: fn('renameBranch'),
        short: fn('short'),
        subject: fn('subject'),
        root: missing('root'),
        gitDir: missing('gitDir'),
        commonDir: missing('commonDir'),
        mergeBase: fn('merge-base'),
        isAncestor: fn('is-ancestor'),
        changed: fn('changed'),
        diff: fn('diff'),
        written: fn('written'),
        worktrees: fn('worktrees'),
        branchRefs: missing('branchRefs'),
        listFiles: fn('listFiles'),
        ignoredDirectories: fn('ignoredDirectories'),
        addedFrom: fn('addedFrom'),
        nameStatus: fn('nameStatus'),
        changedFromHead: fn('changedFromHead'),
        topOf: fn('topOf'),
        gitDirOf: fn('gitDirOf'),
        addWorktree: fn('addWorktree'),
        removeWorktree: fn('removeWorktree'),
        pruneWorktrees: fn('pruneWorktrees'),
        ...answers,
      }),
    )
  }
}

// The project's hooks, off: they do not run on the candidate automation's own worktree, rebase and
// push.
const NO_HOOKS = ['-c', 'core.hooksPath=/dev/null']

// The project's own paths, as a pathspec: the whole tree less the files inside a folder that
// .gitattributes marks linguist-vendored (a vendored repository, read and never changed:
// docs/adr/review-agents.md). A file at the top is never left out, .gitattributes first. OWN reads
// the tree from its top, wherever git runs; OWN_HERE from the directory of a -C.
const VENDORED = ':(top,exclude,glob,attr:linguist-vendored)*/**'
const OWN = ['--', ':/', VENDORED]
const OWN_HERE = ['--', '.', VENDORED]
// Where git reads the attributes from: the tree of `attrs`, else the working tree.
const attrSource = (attrs: string | undefined) => (attrs === undefined ? [] : [`--attr-source=${attrs}`])

// The paths of a -z listing.
const split = (out: string) => out.split('\0').filter(Boolean)

// git on the machine, in the WorkingDir; with `env` added to its environment (the candidate
// automation's authentication in Actions); in a dry run, a push is printed through `dryRun`
// (`[dry-run] git push <args>`) instead of made.
export const gitWith = (options: { env?: Record<string, string>; dryRun?: (line: string) => void } = {}) =>
  Layer.effect(Git)(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      // Its stdout without the trailing newline, and its exit code.
      const exec = (args: string[]) =>
        runProcess('git', args, options.env === undefined ? {} : { env: options.env }).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.mapError((error) => new GitError({ args, output: error.message })),
        )
      const run = (...args: string[]) =>
        Effect.flatMap(exec(args), ({ out, err, code }) =>
          code === 0 ? Effect.succeed(out) : Effect.fail(new GitError({ args, output: err, code })),
        )
      // Its output, or null for any exit but 0: an answer of "none", not a failure.
      const ask = (...args: string[]) => Effect.map(exec(args), ({ out, code }) => (code === 0 ? out : null))
      return Git.of({
        status: run('status', '--porcelain'),
        branch: run('rev-parse', '--abbrev-ref', 'HEAD'),
        current: run('branch', '--show-current'),
        verify: (rev) => ask('rev-parse', '--verify', '--quiet', rev),
        originHead: ask('symbolic-ref', '--short', 'refs/remotes/origin/HEAD'),
        pointingAt: (rev, pattern) =>
          Effect.map(run('for-each-ref', `--points-at=${rev}`, '--format=%(refname)', pattern), (out) =>
            out.split('\n').filter(Boolean),
          ),
        originUrl: Effect.map(ask('remote', 'get-url', 'origin'), (url) => url ?? ''),
        remotes: Effect.map(exec(['config', '--get-regexp', '^remote\\..*\\.(url|gh-resolved)$']), ({ out, code }) =>
          code === 0 ? out : code === 1 ? '' : null,
        ),
        renameBranch: (name) => Effect.asVoid(run('branch', '-m', name)),
        short: (rev) => run('rev-parse', '--short', rev),
        subject: (rev) => run('log', '-1', '--format=%s', rev),
        root: run('rev-parse', '--show-toplevel'),
        gitDir: run('rev-parse', '--absolute-git-dir'),
        commonDir: run('rev-parse', '--path-format=absolute', '--git-common-dir'),
        mergeBase: (a, b) => run('merge-base', a, b),
        // A commit git no longer knows (a rebase dropped it) is no ancestor either.
        isAncestor: (a, b) => Effect.map(exec(['merge-base', '--is-ancestor', a, b]), ({ code }) => code === 0),
        changed: (range, attrs) =>
          Effect.map(run(...attrSource(attrs), 'diff', '--name-only', range, ...OWN), (out) =>
            out.split('\n').filter(Boolean),
          ),
        diff: (range, attrs) => run(...attrSource(attrs), 'diff', range, ...OWN),
        written: (range, attrs) =>
          run(
            ...attrSource(attrs),
            '-c',
            'core.quotePath=false',
            'diff',
            '-U0',
            '--no-color',
            '--no-ext-diff',
            '--no-relative',
            '--src-prefix=a/',
            '--dst-prefix=b/',
            range,
            ...OWN,
          ),
        worktrees: (gitDir) => run('--git-dir', gitDir, 'worktree', 'list', '--porcelain'),
        branchRefs: run('for-each-ref', '--format=%(refname)%09%(upstream:track)', 'refs/heads', 'refs/remotes'),
        listFiles: (dir, options = {}) =>
          Effect.map(
            run(
              '-C',
              dir,
              ...attrSource(options.attrs),
              'ls-files',
              '-z',
              ...(options.others ? [] : ['--cached']),
              '--others',
              '--exclude-standard',
              ...OWN_HERE,
            ),
            split,
          ),
        ignoredDirectories: (dir) =>
          Effect.map(
            run('-C', dir, 'ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'),
            split,
          ),
        // With --attr-source, git 2.54 and 2.56.1 crash now and then (exit 133, 134, 139) comparing the
        // working tree beside a large vendored folder, repos/effect every time, when they read the
        // index with several threads; with one, never.
        addedFrom: (dir, base, attrs = base) =>
          run(
            '-C',
            dir,
            ...attrSource(attrs),
            '-c',
            'core.quotePath=false',
            '-c',
            'core.preloadIndex=false',
            'diff',
            '-U0',
            '--no-renames',
            '--no-color',
            '--no-ext-diff',
            '--relative',
            '--src-prefix=a/',
            '--dst-prefix=b/',
            base,
            ...OWN_HERE,
          ),
        nameStatus: (dir, range, attrs) =>
          ask(
            '-C',
            dir,
            ...attrSource(attrs),
            '-c',
            'core.quotePath=false',
            'diff',
            '--name-status',
            '-M',
            '--no-color',
            range,
            ...OWN_HERE,
          ),
        changedFromHead: (dir) =>
          Effect.map(run('-C', dir, 'diff', '-z', '--name-only', '--no-renames', 'HEAD'), split),
        topOf: (dir) => run('-C', dir, 'rev-parse', '--show-toplevel'),
        gitDirOf: (dir) => run('-C', dir, 'rev-parse', '--absolute-git-dir'),
        addWorktree: (dir, path, { rev = 'HEAD', hooks = true } = {}) =>
          Effect.asVoid(
            run('-C', dir, ...(hooks ? [] : NO_HOOKS), 'worktree', 'add', '--detach', '--quiet', path, rev),
          ),
        removeWorktree: (dir, path) => Effect.asVoid(run('-C', dir, 'worktree', 'remove', '--force', path)),
        pruneWorktrees: (dir) => Effect.asVoid(run('-C', dir, 'worktree', 'prune')),
        ...followOperations(
          (args) => Effect.map(exec(args), ({ out, err, code }) => ({ status: code, stdout: out.trim(), stderr: err })),
          options.dryRun,
        ),
      })
    }),
  )

// git on the machine, in the WorkingDir.
export const GitLive = gitWith()

// --- The candidate following its base (src/ci/candidate.ts) -------------------------------------
//
// What the candidate automation runs on the clone to follow the base: each git command's outcome,
// its exit code included, since the automation reads a conflict or a refused push from it. A
// GitError only when git cannot start. The project's hooks do not run on the automation's own
// rebase and push.

export interface GitResult {
  status: number
  stdout: string
  stderr: string
}

export interface FollowOperations {
  readonly isShallow: Run<GitResult>
  // Fetches `branches` from origin into their remote refs, unshallowing a shallow clone.
  readonly fetchBranches: (fetch: { branches: string[]; unshallow: boolean }) => Run<GitResult>
  // In the worktree `dir`: a rebase onto `onto` that keeps empty commits, its abort, HEAD, and the
  // files in conflict.
  readonly rebaseIn: (rebase: { dir: string; onto: string }) => Run<GitResult>
  readonly abortRebaseIn: (dir: string) => Run<GitResult>
  readonly headIn: (dir: string) => Run<GitResult>
  readonly conflictsIn: (dir: string) => Run<GitResult>
  // The tree of a merge of `theirs` into `ours`, with the names of the files in conflict.
  readonly mergeTree: (merge: { ours: string; theirs: string }) => Run<GitResult>
  readonly commitTree: (commit: { tree: string; parents: string[]; messages: string[] }) => Run<GitResult>
  // Pushes `sha` to origin's `branch`, with a lease on `expected` when given.
  readonly pushBranch: (push: { sha: string; branch: string; expected?: string }) => Run<GitResult>
}

export const FOLLOW_OPERATIONS = [
  'isShallow',
  'fetchBranches',
  'rebaseIn',
  'abortRebaseIn',
  'headIn',
  'conflictsIn',
  'mergeTree',
  'commitTree',
  'pushBranch',
] as const satisfies ReadonlyArray<keyof FollowOperations>

// The arguments of a push, as git is run with them and a dry run prints them.
export const pushArgs = ({ sha, branch, expected }: { sha: string; branch: string; expected?: string }) => [
  ...(expected === undefined ? [] : [`--force-with-lease=refs/heads/${branch}:${expected}`]),
  'origin',
  `${sha}:refs/heads/${branch}`,
]

export function followOperations(
  run: (args: string[]) => Run<GitResult>,
  dryRun?: (line: string) => void,
): FollowOperations {
  return {
    isShallow: run(['rev-parse', '--is-shallow-repository']),
    fetchBranches: ({ branches, unshallow }) =>
      run([
        'fetch',
        '--no-tags',
        ...(unshallow ? ['--unshallow'] : []),
        'origin',
        ...branches.map((branch) => `+refs/heads/${branch}:refs/remotes/origin/${branch}`),
      ]),
    rebaseIn: ({ dir, onto }) => run(['-C', dir, ...NO_HOOKS, 'rebase', '--keep-empty', onto]),
    abortRebaseIn: (dir) => run(['-C', dir, ...NO_HOOKS, 'rebase', '--abort']),
    headIn: (dir) => run(['-C', dir, 'rev-parse', 'HEAD']),
    conflictsIn: (dir) => run(['-C', dir, 'diff', '--name-only', '--diff-filter=U']),
    mergeTree: ({ ours, theirs }) => run(['merge-tree', '--write-tree', '--name-only', '--no-messages', ours, theirs]),
    commitTree: ({ tree, parents, messages }) =>
      run(['commit-tree', tree, ...parents.flatMap((p) => ['-p', p]), ...messages.flatMap((m) => ['-m', m])]),
    pushBranch: (push) => {
      const args = pushArgs(push)
      if (dryRun) {
        const print = dryRun
        return Effect.sync(() => {
          print(`[dry-run] git push ${args.join(' ')}`)
          return { status: 0, stdout: '', stderr: '' }
        })
      }
      return run([...NO_HOOKS, 'push', ...args])
    },
  }
}
