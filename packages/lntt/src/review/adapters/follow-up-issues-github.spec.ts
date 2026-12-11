import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { Gh, GhError } from '../../platform/gh.ts'
import { FollowUpIssues } from '../ports/follow-up-issues.ts'
import { FollowUpIssuesGitHub } from './follow-up-issues-github.ts'

// What #12 is, when gh answers with a page or prints an error; `asked` is what gh was asked.
const find = (answer: { url: string } | { error: string }) => {
  const asked: unknown[] = []
  const gh = Gh.memory({
    issueLink: (query) =>
      Effect.suspend(() => {
        asked.push(query)
        return 'url' in answer
          ? Effect.succeed({ title: 't', url: answer.url })
          : Effect.fail(new GhError({ args: ['api'], output: answer.error }))
      }),
  })
  return Effect.flatMap(FollowUpIssues, (issues) => Effect.result(issues.find(12))).pipe(
    Effect.map((result) => ({ asked, said: result._tag === 'Success' ? result.success : result.failure })),
    Effect.provide(FollowUpIssuesGitHub.pipe(Layer.provide(gh))),
  )
}

describe('the issue a number names on GitHub', () => {
  it.effect('an issue, or a pull request, by its page; asked of this repository', () =>
    Effect.gen(function* () {
      const issue = yield* find({ url: 'https://github.com/o/r/issues/12' })
      assert.deepStrictEqual(issue, { said: 'issue', asked: [{ repo: '{owner}/{repo}', number: 12 }] })
      assert.strictEqual((yield* find({ url: 'https://github.com/o/r/pull/12' })).said, 'pull request')
    }),
  )

  it.effect('a 404 is nothing; any other failure says the first line gh printed, and nothing of the issue', () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* find({ error: 'gh: Not Found (HTTP 404)' })).said, 'nothing')
      const { said } = yield* find({ error: 'error connecting to api.github.com\ncheck your connection\n' })
      assert.deepInclude(said, { _tag: 'IssueUnread', said: 'error connecting to api.github.com' })
      assert.deepInclude((yield* find({ error: '' })).said, { _tag: 'IssueUnread', said: '' }, 'gh printed nothing')
    }),
  )
})
