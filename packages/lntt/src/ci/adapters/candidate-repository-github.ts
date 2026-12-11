// CandidateRepositoryGitHub: the candidate's pull requests, branches and issues
// (../ports/candidate-repository.ts) on GitHub, through gh with the repository's token. In a dry
// run the Gh service prints each write and answers nothing, so a commit has a placeholder for a
// sha and a pull request the number 0.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { Gh, type GhError } from '../../platform/gh.ts'
import type { OpenCandidate, OpenPullRequest } from '../domain/candidate.ts'
import { CandidateFailed, CandidateRepository, type MergedPullRequest } from '../ports/candidate-repository.ts'
import { ghDocument, ghLines, listOf } from './gh-answers.ts'

const OPEN_PRS_QUERY = `query($owner: String!, $name: String!, $endCursor: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, first: 100, after: $endCursor) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number baseRefName headRefName
        author { login }
        labels(first: 50) { nodes { name } }
        timelineItems(last: 1, itemTypes: [BASE_REF_CHANGED_EVENT, AUTOMATIC_BASE_CHANGE_SUCCEEDED_EVENT]) {
          nodes {
            __typename
            ... on BaseRefChangedEvent { previousRefName currentRefName }
            ... on AutomaticBaseChangeSucceededEvent { oldBase newBase }
          }
        }
      }
    }
  }
}`

// An open pull request in the answer to OPEN_PRS_QUERY.
interface OpenPrNode {
  number: number
  baseRefName: string
  headRefName: string
  author?: { login: string } | null
  labels: { nodes: Array<{ name: string }> }
  timelineItems: {
    nodes: Array<{ previousRefName?: string; currentRefName?: string; oldBase?: string; newBase?: string }>
  }
}

const openPullRequestOf = (pr: OpenPrNode): OpenPullRequest => {
  const change = pr.timelineItems.nodes[0]
  return {
    number: pr.number,
    baseRef: pr.baseRefName,
    headRef: pr.headRefName,
    ...(pr.author?.login ? { author: pr.author.login } : {}),
    labels: pr.labels.nodes.map((label) => label.name),
    lastBaseChange: change
      ? {
          from: (change.previousRefName ?? change.oldBase) as string,
          to: (change.currentRefName ?? change.newBase) as string,
        }
      : null,
  }
}

// A pull request as `gh pr view` gives it.
interface PullRequestView {
  number: number
  title: string
  body: string | null
  baseRefName: string
  headRefName: string
  labels: Array<{ name: string }>
  mergedAt: string | null
  author?: { login: string } | null
  isCrossRepository?: boolean
}

const failed = ({ message }: GhError) => new CandidateFailed({ message })

// `repository`: the one the session names (GITHUB_REPOSITORY, read by ../live.ts); without it, the
// one gh works on.
export const CandidateRepositoryGitHub = (options: { readonly repository?: string } = {}) =>
  Layer.effect(CandidateRepository)(
    Effect.gen(function* () {
      const gh = yield* Gh
      const said = <A>(call: Effect.Effect<A, GhError>) => Effect.mapError(call, failed)
      const read = <A, B>(args: string[], of: (value: A) => B) => said(ghDocument(gh.run, args, of))
      const write = (args: string[], input?: string) =>
        said(gh.run(args, { write: true, ...(input === undefined ? {} : { input }) }))
      const mergedInto = (repo: string, base: string, fields: string) =>
        read(
          ['pr', 'list', '--repo', repo, '--state', 'merged', '--base', base, '--limit', '500', '--json', fields],
          listOf<MergedPullRequest>,
        )
      return CandidateRepository.of({
        repository: options.repository === undefined ? said(gh.repository) : Effect.succeed(options.repository),
        candidates: ({ repo, base, prefix }) =>
          read(
            [
              'pr',
              'list',
              '--repo',
              repo,
              '--state',
              'open',
              '--base',
              base,
              '--search',
              `head:${prefix}`,
              '--json',
              'number,headRefName,headRefOid,body',
            ],
            listOf<OpenCandidate>,
          ),
        branchesUnder: ({ repo, prefix }) =>
          read(['api', `repos/${repo}/git/matching-refs/heads/${prefix}`], (refs) =>
            listOf<{ ref: string }>(refs).map((ref) => ref.ref.replace(/^refs\/heads\//, '')),
          ),
        headsUnder: ({ repo, prefix }) =>
          read(
            [
              'pr',
              'list',
              '--repo',
              repo,
              '--state',
              'all',
              '--search',
              `head:${prefix}`,
              '--limit',
              '100',
              '--json',
              'headRefName',
            ],
            (prs) => listOf<{ headRefName: string }>(prs).map((pr) => pr.headRefName),
          ),
        tipOf: ({ repo, branch }) =>
          read(['api', `repos/${repo}/commits/${branch}`], (c: { sha: string; commit: { tree: { sha: string } } }) => ({
            sha: c.sha,
            tree: c.commit.tree.sha,
          })),
        openPullRequests: ({ repo }) => {
          const [owner = '', name = ''] = repo.split('/')
          const args = [
            ...['api', 'graphql', '--paginate', '-f', `query=${OPEN_PRS_QUERY}`],
            ...['-f', `owner=${owner}`, '-f', `name=${name}`],
            ...['--jq', '[.data.repository.pullRequests.nodes[]]'],
          ]
          return Effect.flatMap(said(ghLines<OpenPrNode[]>(gh.run, args)), (pages) =>
            Effect.try({
              try: () => pages.flat().map(openPullRequestOf),
              catch: (error) =>
                new CandidateFailed({
                  message: `the open pull requests: an answer of another shape (${(error as Error).message})`,
                }),
            }),
          )
        },
        pullRequest: ({ repo, number }) =>
          read(
            [
              'pr',
              'view',
              String(number),
              '--repo',
              repo,
              '--json',
              'number,title,body,baseRefName,headRefName,labels,mergedAt,author,isCrossRepository',
            ],
            (pr: PullRequestView) => ({
              number: pr.number,
              title: pr.title,
              body: pr.body ?? '',
              baseRef: pr.baseRefName,
              headRef: pr.headRefName,
              labels: pr.labels.map((label) => label.name),
              merged: Boolean(pr.mergedAt),
              ...(pr.author?.login ? { author: pr.author.login } : {}),
              ...(pr.isCrossRepository !== undefined ? { fromFork: pr.isCrossRepository } : {}),
            }),
          ),
        pullRequestsFrom: ({ repo, head, base }) =>
          read(
            ['pr', 'list', '--repo', repo, '--state', 'open', '--head', head, '--base', base, '--json', 'number,body'],
            listOf<{ number: number; body: string }>,
          ),
        mergedInto: ({ repo, base }) => mergedInto(repo, base, 'number,title,body,mergedAt'),
        bodiesMergedInto: ({ repo, base }) => mergedInto(repo, base, 'number,body'),
        behind: ({ repo, base, head }) =>
          read(
            [
              'api',
              `repos/${repo}/compare/${base}...${head}`,
              '--jq',
              '{behindBy: .behind_by, base: .base_commit.sha}',
            ],
            (compared: { behindBy: number; base: string }) => compared,
          ),
        issue: ({ repo, number }) =>
          read(
            ['api', `repos/${repo}/issues/${number}`, '--jq', '{state: .state, isPr: (.pull_request != null)}'],
            (issue: { state: string; isPr: boolean }) => ({ number, state: issue.state, isPr: issue.isPr }),
          ),
        issueComments: ({ repo, number }) =>
          Effect.map(
            said(
              ghLines<string[]>(gh.run, [
                'api',
                '--paginate',
                `repos/${repo}/issues/${number}/comments`,
                '--jq',
                '[.[].body]',
              ]),
            ),
            (pages) => pages.flat(),
          ),
        pullRequestComments: ({ repo, number }) =>
          Effect.map(said(gh.issueComments({ repo, number })), (comments) => comments.map((c) => c.body ?? '')),

        createBranch: Effect.fnUntraced(function* ({ repo, name, from, message }) {
          const commit = yield* write([
            'api',
            `repos/${repo}/git/commits`,
            '-f',
            `message=${message}`,
            '-f',
            `tree=${from.tree}`,
            '-f',
            `parents[]=${from.sha}`,
            '--jq',
            '.sha',
          ])
          const sha = commit || '<sha of the empty commit>'
          yield* write(['api', `repos/${repo}/git/refs`, '-f', `ref=refs/heads/${name}`, '-f', `sha=${sha}`])
        }),
        createPullRequest: Effect.fnUntraced(function* ({ repo, base, head, title, body }) {
          const url = yield* write(
            [
              ...['pr', 'create', '--repo', repo, '--draft', '--base', base, '--head', head],
              ...['--title', title, '--body-file', '-'],
            ],
            body,
          )
          const number = Number(/\/pull\/(\d+)/.exec(url)?.[1] ?? 0)
          // Only a dry run creates none: a URL without a number is gh answering otherwise than expected.
          if (number === 0 && url !== '')
            return yield* new CandidateFailed({ message: `gh pr create gave no pull request number: ${url}` })
          return number
        }),
        retarget: ({ repo, number, base }) =>
          Effect.asVoid(write(['pr', 'edit', String(number), '--repo', repo, '--base', base])),
        editBody: ({ repo, number, body }) =>
          Effect.asVoid(write(['pr', 'edit', String(number), '--repo', repo, '--body-file', '-'], body)),
        commentPullRequest: (comment) => Effect.asVoid(said(gh.commentPullRequest(comment))),
        commentIssue: (comment) => Effect.asVoid(said(gh.commentIssue(comment))),
        closeIssue: ({ repo, number }) =>
          Effect.asVoid(write(['issue', 'close', String(number), '--repo', repo, '--reason', 'completed'])),
      })
    }),
  )
