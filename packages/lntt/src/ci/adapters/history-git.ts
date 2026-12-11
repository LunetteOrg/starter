// HistoryGit: the candidate's history (../ports/history.ts) in the git clone of the WorkingDir:
// branches, a rebase, a merge, a push to origin. The rebase runs in a worktree of its own, in a
// temporary folder removed with the scope, so the clone's working tree is never touched. The
// project's hooks do not run on the automation's own rebase and push.

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import { ChildProcessSpawner } from 'effect/process'
import { run as runProcess } from '../../platform/process.ts'
import { type CombinedHistory, History, HistoryFailed } from '../ports/history.ts'

const NO_HOOKS = ['-c', 'core.hooksPath=/dev/null']

const lines = (out: string) => out.split('\n').filter((line) => line !== '')

// The line of git's error that says why: the rejected ref, else the first error.
export function pushError(stderr: string): string {
  const said = stderr
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
  return (
    said.find((line) => line.startsWith('!')) ??
    said.find((line) => /^(error|fatal|remote):/.test(line)) ??
    said[0] ??
    'no message'
  )
}

// In Actions, git authenticates to github.com with the token through its environment
// (an extra header, as actions/checkout sets it), never through its arguments, so the
// token shows in no command line and no log.
export function gitAuthEnv(env: Record<string, string | undefined>): Record<string, string> {
  const token = env.GH_TOKEN
  if (!env.GITHUB_ACTIONS || !token) return {}
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`,
  }
}

// `env` is added to git's environment (gitAuthEnv); in a dry run a push is printed through `dryRun`
// (`[dry-run] git push <args>`) instead of made.
export const HistoryGit = (options: { env?: Record<string, string>; dryRun?: (line: string) => void } = {}) =>
  Layer.effect(History)(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const fs = yield* FileSystem.FileSystem
      // A git command's outcome, its exit code included: a conflict and a refused push are read from
      // it. It fails only when git cannot start.
      const git = (...args: string[]) =>
        runProcess('git', args, options.env === undefined ? {} : { env: options.env }).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.mapError((error) => new HistoryFailed({ message: `git ${args.join(' ')} failed: ${error.message}` })),
          Effect.map(({ out, err, code }) => ({ out: out.trim(), err, code })),
        )
      const failed = (what: string, err: string) =>
        Effect.fail(new HistoryFailed({ message: `git ${what} failed: ${pushError(err)}` }))
      // Its stdout; `what` names the command in the failure.
      const must = (what: string, ...args: string[]) =>
        Effect.flatMap(git(...args), ({ out, err, code }) => (code === 0 ? Effect.succeed(out) : failed(what, err)))
      // The object a revision names, null when it names none.
      const verify = (rev: string) =>
        Effect.map(git('rev-parse', '--verify', '--quiet', rev), ({ out, code }) => (code === 0 ? out : null))

      const temporaryWorktree = Effect.fnUntraced(function* (head: string) {
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: 'lntt-follow-' }).pipe(
          Effect.flatMap((made) => fs.realPath(made)),
          Effect.mapError(({ message }) => new HistoryFailed({ message })),
        )
        yield* Effect.addFinalizer(() => Effect.ignore(git('worktree', 'remove', '--force', dir)))
        yield* must('worktree add', ...[...NO_HOOKS, 'worktree', 'add', '--detach', '--quiet', dir, head])
        return dir
      })

      return History.of({
        head: verify('HEAD'),
        bring: Effect.fnUntraced(function* (branches) {
          const shallow = (yield* must('rev-parse', 'rev-parse', '--is-shallow-repository')) === 'true'
          yield* must(
            'fetch',
            ...['fetch', '--no-tags', ...(shallow ? ['--unshallow'] : []), 'origin'],
            ...branches.map((branch) => `+refs/heads/${branch}:refs/remotes/origin/${branch}`),
          )
        }),
        published: (branch) => {
          const ref = `refs/remotes/origin/${branch}`
          return Effect.flatMap(verify(ref), (found) =>
            found === null
              ? Effect.fail(new HistoryFailed({ message: `git rev-parse failed: no ${ref} after the fetch` }))
              : Effect.succeed(found),
          )
        },
        has: (commit) => Effect.map(verify(`${commit}^{commit}`), (found) => found !== null),
        // The candidate opens with an empty commit, kept; merges of the base in its
        // history are dropped, their commits being in the base.
        replay: ({ head, onto }) =>
          Effect.scoped(
            Effect.gen(function* () {
              const dir = yield* temporaryWorktree(head)
              const rebase = yield* git('-C', dir, ...NO_HOOKS, 'rebase', '--keep-empty', onto)
              if (rebase.code === 0)
                return { head: (yield* git('-C', dir, 'rev-parse', 'HEAD')).out } as CombinedHistory
              const files = lines((yield* git('-C', dir, 'diff', '--name-only', '--diff-filter=U')).out)
              yield* git('-C', dir, ...NO_HOOKS, 'rebase', '--abort')
              return files.length === 0 ? yield* failed('rebase', rebase.err) : { files }
            }),
          ),
        join: Effect.fnUntraced(function* ({ head, other, message }) {
          const merge = yield* git('merge-tree', '--write-tree', '--name-only', '--no-messages', head, other)
          const said = lines(merge.out)
          if (merge.code === 1) return { files: [...new Set(said.slice(1))] }
          if (merge.code !== 0) return yield* failed('merge-tree', merge.err)
          const commit = yield* must(
            'commit-tree',
            ...['commit-tree', said[0] ?? '', '-p', head, '-p', other],
            ...message.flatMap((paragraph) => ['-m', paragraph]),
          )
          return { head: commit }
        }),
        publish: Effect.fnUntraced(function* ({ head, branch, replacing }) {
          const args = [
            ...(replacing === undefined ? [] : [`--force-with-lease=refs/heads/${branch}:${replacing}`]),
            ...['origin', `${head}:refs/heads/${branch}`],
          ]
          if (options.dryRun) {
            options.dryRun(`[dry-run] git push ${args.join(' ')}`)
            return null
          }
          const push = yield* git(...NO_HOOKS, 'push', ...args)
          return push.code === 0 ? null : pushError(push.err)
        }),
      })
    }),
  )
