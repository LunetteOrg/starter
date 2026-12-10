import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { Gh, GhError } from '../../platform/gh.ts'
import { PullRequests } from '../ports/pull-requests.ts'
import { PullRequestsGitHub } from './github.ts'

const on = (gh: Partial<Gh['Service']>) => PullRequestsGitHub.pipe(Layer.provide(Gh.memory(gh)))

describe('PullRequestsGitHub', () => {
  it.effect('reads a pull request, and the comments of one of the repository gh works on', () =>
    Effect.gen(function* () {
      const asked: unknown[] = []
      const layer = on({
        pullRequest: (number) => Effect.succeed({ number: number ?? 7, body: 'b', headRefName: 'feat/7/x' }),
        issueComments: (query) => {
          asked.push(query)
          return Effect.succeed([{ id: 1, body: 'hello' }])
        },
      })
      yield* Effect.gen(function* () {
        const pulls = yield* PullRequests
        assert.deepStrictEqual(yield* pulls.read(), { number: 7, body: 'b', headRefName: 'feat/7/x' })
        assert.strictEqual((yield* pulls.read(12)).number, 12)
        assert.deepStrictEqual(yield* pulls.comments(7), [{ id: 1, body: 'hello' }])
      }).pipe(Effect.provide(layer))
      assert.deepStrictEqual(asked, [{ repo: '{owner}/{repo}', number: 7 }])
    }),
  )

  it.effect('what gh cannot read is said in one line: the command, and its first line or no JSON', () =>
    Effect.gen(function* () {
      const why = (args: string[], output: string) =>
        Effect.flatMap(PullRequests, (pulls) => Effect.flip(pulls.read())).pipe(
          Effect.map((error) => error.message),
          Effect.provide(on({ pullRequest: () => Effect.fail(new GhError({ args, output })) })),
        )
      assert.strictEqual(
        yield* why(['pr', 'view'], 'no pull requests found for branch "main"\nmore'),
        'gh pr view failed: no pull requests found for branch "main"',
      )
      assert.strictEqual(yield* why(['pr', 'view', '80'], 'not JSON: <html>'), 'gh pr view 80 printed no JSON')
      assert.strictEqual(yield* why(['pr', 'view'], ''), 'gh pr view failed')
    }),
  )
})
