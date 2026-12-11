// GitHub's CLI, shared across areas (docs/adr/lntt-architecture.md#an-area-and-its-folders): what
// lntt's modules on Effect read from GitHub, each a typed Effect. The live layer runs gh through
// platform/process.ts, in the WorkingDir read on each call, so gh finds the repository there;
// Gh.memory answers from a record, for a spec. The live layer takes a token (the candidate
// automation's Projects token, a second layer of Gh) and a dry run, which prints a write's command
// instead of running it; Gh.over runs the same operations over any runner, for a spec that answers
// gh's arguments. An area's adapters reach GitHub here; its use cases reach it through the area's
// own ports.

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { ChildProcessSpawner } from 'effect/process'
import { run as runProcess } from './process.ts'

// gh exited non-zero, could not start, or answered what is not JSON (or a GraphQL answer with
// errors): the command and what it said. `missing`: gh is not installed, so nothing could be asked.
export class GhError extends Data.TaggedError('GhError')<{
  args: readonly string[]
  output: string
  missing?: boolean
}> {
  get message() {
    return `gh ${this.args.slice(0, 2).join(' ')} failed${this.output ? `: ${this.output}` : ''}`
  }
}

// What gh says, in a GhError's message, of a token without the permission a call needs.
export const NOT_PERMITTED = /resource not accessible|forbidden|insufficient|required scope|has not been granted/i

type Run<A> = Effect.Effect<A, GhError>

// An open pull request, by its head.
export interface PullRequestHead {
  number: number
  headRefName: string
}

// An issue as the REST API gives it, with what lntt reads of it.
export interface Issue {
  title: string
  labels: { name: string }[]
  type?: { name: string } | null
}

// An issue a search found.
export interface IssueHit {
  number: number
  title: string
  url: string
}

// A comment of an issue or a pull request.
export interface Comment {
  id: number
  body: string
}

// A pull request's body and head, as lntt check reads them.
export interface PullRequestBody {
  number: number
  body: string | null
  headRefName: string
}

export interface GhOperations {
  // gh run with these arguments: what an adapter asks that no other shares.
  readonly run: GhRunner
  // owner/name of the repository gh works on.
  readonly repository: Run<string>
  // The open pull requests of `repo` into `base` that GitHub finds with `search`.
  readonly openPullRequests: (query: { repo: string; base: string; search: string }) => Run<PullRequestHead[]>
  // Issue `number` of the repository gh works on.
  readonly issue: (number: number) => Run<Issue>
  // An issue or pull request of `repo` by its number: its title and URL as gh prints them, not
  // yet made safe to show.
  readonly issueLink: (query: { repo: string; number: number }) => Run<{ title: string; url: string }>
  // One request to GitHub's GraphQL API: its data; an answer with errors is a GhError of their
  // messages. A mutation is a write, as in every operation that sends a query.
  readonly graphql: (query: string, variables: Record<string, unknown>) => Run<Record<string, unknown>>
  // The same request with its variables as -f (strings) and -F (numbers) fields, which a dry run
  // prints on one line; what errors GitHub answers are gh's own failure.
  readonly graphqlFields: (query: string, variables: Record<string, unknown>) => Run<Record<string, unknown>>
  // The open issues of `repo` GitHub finds with `words`, at most 20.
  readonly searchIssues: (query: { repo: string; words: string }) => Run<IssueHit[]>
  // Opens an issue, comments an issue or a pull request: the URL gh prints.
  readonly createIssue: (issue: { repo: string; title: string; body: string }) => Run<string>
  readonly commentIssue: (comment: { repo: string; number: number; body: string }) => Run<string>
  // `<new>`: a pull request a dry run created, with no number yet.
  readonly commentPullRequest: (comment: { repo: string; number: number | '<new>'; body: string }) => Run<string>
  // Every comment of issue or pull request `number`, in order, read page by page.
  readonly issueComments: (query: { repo: string; number: number }) => Run<Comment[]>
  // Replaces the body of comment `id`.
  readonly updateComment: (comment: { repo: string; id: number; body: string }) => Run<void>

  // What lntt check's body area reads: pull request `number` of the repository gh works on, the
  // current branch's when none is given.
  readonly pullRequest: (number?: number) => Run<PullRequestBody>
}

export class Gh extends Context.Service<Gh, GhOperations>()('@lntt/lntt/gh/Gh') {
  // GitHub in memory: each operation answers from `answers`, and one not given fails as gh would
  // without a connection.
  static memory(answers: Partial<GhOperations>) {
    const missing = (name: string) => Effect.fail(new GhError({ args: [name], output: 'not answered' }))
    const fn = (name: string) => () => missing(name)
    return Layer.succeed(Gh)(
      Gh.of({
        run: fn('run'),
        repository: missing('repository'),
        openPullRequests: fn('openPullRequests'),
        issue: fn('issue'),
        issueLink: fn('issueLink'),
        graphql: fn('graphql'),
        graphqlFields: fn('graphqlFields'),
        searchIssues: fn('searchIssues'),
        createIssue: fn('createIssue'),
        commentIssue: fn('commentIssue'),
        commentPullRequest: fn('commentPullRequest'),
        issueComments: fn('issueComments'),
        updateComment: fn('updateComment'),
        pullRequest: fn('pullRequest'),
        ...answers,
      } as GhOperations),
    )
  }

  // gh's operations over `runner`, which answers gh's arguments (`write` for a call that changes
  // GitHub): a spec's record of answers, or another process.
  static over(runner: GhRunner) {
    return Layer.succeed(Gh)(Gh.of(operations(runner)))
  }
}

// Runs gh with these arguments, `input` on its stdin: its stdout. `write` marks a call that changes
// GitHub, which a dry run prints instead of making.
export type GhRunner = (args: string[], options?: { input?: string; write?: boolean }) => Run<string>

// Whether a GraphQL document holds a mutation: strings and comments aside, a definition that starts
// with the word, outside every selection and variable list.
export function isMutation(query: string): boolean {
  let text = query.replace(/"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|#[^\n]*/g, ' ')
  for (let before = ''; before !== text; ) {
    before = text
    text = text.replace(/\([^()]*\)/g, ' ').replace(/\{[^{}]*\}/g, ';')
  }
  return /(?:^|;)[\s,]*mutation\b/.test(text)
}

// The GraphQL document a call of gh sends: its `query` field, or the one of the JSON on its stdin;
// none when its stdin is no JSON, which gh refuses.
function queryOf(args: readonly string[], input: string | undefined): string | undefined {
  if (args[0] !== 'api' || args[1] !== 'graphql') return undefined
  if (input !== undefined) {
    try {
      return (JSON.parse(input) as { query: string }).query
    } catch {
      return undefined
    }
  }
  return args.find((arg) => arg.startsWith('query='))?.slice('query='.length)
}

// `runner`, with a GraphQL mutation marked as a write whoever sends it: a dry run prints it.
const markingMutations =
  (runner: GhRunner): GhRunner =>
  (args, options = {}) =>
    runner(args, isMutation(queryOf(args, options.input) ?? '') ? { ...options, write: true } : options)

// gh on the machine, in the WorkingDir; with `token` as GH_TOKEN; in a dry run, a write is printed
// through `dryRun` (`[dry-run] gh <args>`, then its stdin) and answers nothing, a GraphQL mutation
// an empty object.
export const ghWith = (options: { token?: string; dryRun?: (line: string) => void } = {}) =>
  Layer.effect(Gh)(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const env = options.token ? { GH_TOKEN: options.token } : undefined
      // Its stdout, `input` on its stdin; gh's own refusal text (a token without a permission) is in
      // the error.
      const runner: GhRunner = (args, { input, write } = {}) => {
        if (write && options.dryRun) {
          const print = options.dryRun
          return Effect.sync(() => {
            print(`[dry-run] gh ${args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ')}`)
            if (input !== undefined) print(`[dry-run] stdin:\n${input}`)
            return args[1] === 'graphql' ? '{}' : ''
          })
        }
        return runProcess('gh', args, {
          ...(input === undefined ? {} : { input }),
          ...(env === undefined ? {} : { env }),
        }).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.mapError(
            (error) =>
              new GhError({
                args,
                output: error.message,
                missing: error.reason._tag === 'NotFound',
              }),
          ),
          Effect.flatMap(({ out, err, code }) =>
            // A failure with nothing on stderr says it on stdout (an error body of gh api).
            code === 0 ? Effect.succeed(out) : Effect.fail(new GhError({ args, output: err || out })),
          ),
        )
      }
      return Gh.of(operations(runner))
    }),
  )

// The -f (string) and -F (number) fields of a GraphQL request: an Int! sent as a string is refused.
const fieldsOf = (variables: Record<string, unknown>) =>
  Object.entries(variables).flatMap(([key, value]) => [typeof value === 'number' ? '-F' : '-f', `${key}=${value}`])

// Every operation, over a runner.
function operations(given: GhRunner): GhOperations {
  const runner = markingMutations(given)
  const runWith = (input: string | undefined, args: string[]) => runner(args, input === undefined ? {} : { input })
  const writeWith = (input: string | undefined, args: string[]) =>
    runner(args, { write: true, ...(input === undefined ? {} : { input }) })
  const run = (...args: string[]) => runWith(undefined, args)
  const parse = <A>(args: string[], out: string) =>
    Effect.try({
      try: () => JSON.parse(out) as A,
      catch: () => new GhError({ args, output: `not JSON: ${out.slice(0, 80)}` }),
    })
  const json = <A>(...args: string[]) => Effect.flatMap(run(...args), (out) => parse<A>(args, out))
  return {
    run: runner,
    repository: run('repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'),
    openPullRequests: ({ repo, base, search }) =>
      json<PullRequestHead[]>(
        'pr',
        'list',
        '--repo',
        repo,
        '--state',
        'open',
        '--base',
        base,
        '--search',
        search,
        '--json',
        'number,headRefName',
      ),
    issue: (number) => json<Issue>('api', `repos/{owner}/{repo}/issues/${number}`),
    issueLink: ({ repo, number }) =>
      Effect.map(run('api', `repos/${repo}/issues/${number}`, '--jq', '[.title, .html_url] | @tsv'), (out) => {
        const [title = '', url = ''] = out.trim().split('\t')
        return { title, url }
      }),
    graphql: (query, variables) => {
      const args = ['api', 'graphql', '--input', '-']
      return runWith(JSON.stringify({ query, variables }), args).pipe(
        Effect.flatMap((out) => parse<{ data?: Record<string, unknown>; errors?: { message: string }[] }>(args, out)),
        Effect.flatMap((body) =>
          body.errors?.length
            ? Effect.fail(new GhError({ args, output: body.errors.map((e) => e.message).join('; ') }))
            : Effect.succeed(body.data ?? {}),
        ),
      )
    },
    graphqlFields: (query, variables) => {
      const args = ['api', 'graphql', '-f', `query=${query}`, ...fieldsOf(variables)]
      return Effect.flatMap(runner(args), (out) =>
        out === ''
          ? Effect.succeed({})
          : Effect.map(parse<{ data?: Record<string, unknown> }>(args, out), (body) => body.data ?? {}),
      )
    },
    searchIssues: ({ repo, words }) =>
      Effect.flatMap(
        run(
          'issue',
          'list',
          '--repo',
          repo,
          '--state',
          'open',
          '--search',
          words,
          '--json',
          'number,title,url',
          '--limit',
          '20',
        ),
        (out) => (out === '' ? Effect.succeed([]) : parse<IssueHit[]>(['issue', 'list'], out)),
      ),
    createIssue: ({ repo, title, body }) =>
      writeWith(body, ['issue', 'create', '--repo', repo, '--title', title, '--body-file', '-']),
    commentIssue: ({ repo, number, body }) =>
      writeWith(body, ['issue', 'comment', String(number), '--repo', repo, '--body-file', '-']),
    commentPullRequest: ({ repo, number, body }) =>
      writeWith(body, ['pr', 'comment', String(number), '--repo', repo, '--body-file', '-']),
    issueComments: ({ repo, number }) => {
      const args = ['api', '--paginate', `repos/${repo}/issues/${number}/comments`, '--jq', '.[] | {id, body}']
      return Effect.flatMap(run(...args), (out) =>
        Effect.forEach(
          out.split('\n').filter((line) => line.trim() !== ''),
          (line) => parse<Comment>(args, line),
        ),
      )
    },
    updateComment: ({ repo, id, body }) =>
      Effect.asVoid(
        writeWith(JSON.stringify({ body }), [
          'api',
          '-X',
          'PATCH',
          `repos/${repo}/issues/comments/${id}`,
          '--input',
          '-',
        ]),
      ),
    pullRequest: (number) =>
      json<PullRequestBody>(
        'pr',
        'view',
        ...(number === undefined ? [] : [String(number)]),
        '--json',
        'number,body,headRefName',
      ),
  }
}

// gh on the machine, in the WorkingDir.
export const GhLive = ghWith()
