import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as TestConsole from 'effect/testing/TestConsole'
import { Gh, GhError } from '../../platform/gh.ts'
import { RetroThread } from '../ports/retro-thread.ts'
import { RetroThreadGitHub } from './github.ts'

// RetroThreadGitHub over gh in memory: what it asks gh, and what a dry run says instead of writing.
const github = (options: { dryRun: boolean; repository?: string }) => {
  const asked: string[] = []
  const gh = Gh.memory({
    repository: Effect.succeed('me/mine'),
    openPullRequests: ({ repo, base, search }) =>
      Effect.sync(() => {
        asked.push(`pr list ${repo} ${base} ${search}`)
        return [{ number: 80, headRefName: 'candidate/8' }]
      }),
    issueComments: () => Effect.succeed([{ id: 7, body: 'x' }]),
    commentPullRequest: ({ repo, number }) =>
      Effect.sync(() => {
        asked.push(`pr comment ${number} --repo ${repo}`)
        return ''
      }),
    updateComment: ({ repo, id }) =>
      Effect.sync(() => void asked.push(`api PATCH repos/${repo}/issues/comments/${id}`)),
  })
  const run = <A, E>(program: (thread: RetroThread['Service']) => Effect.Effect<A, E>) =>
    Effect.gen(function* () {
      const result = yield* Effect.flatMap(RetroThread, program)
      return { result, out: (yield* TestConsole.logLines).join('\n') }
    }).pipe(
      Effect.provide(
        Layer.mergeAll(RetroThreadGitHub(options).pipe(Layer.provide(gh)), Layer.fresh(TestConsole.layer)),
      ),
    )
  return { asked, run }
}

describe('RetroThreadGitHub', () => {
  it.effect("the repository the session names, else gh's; open pull requests searched by head", () =>
    Effect.gen(function* () {
      const named = github({ dryRun: false, repository: 'o/r' })
      assert.strictEqual((yield* named.run((t) => t.repository)).result, 'o/r')
      const resolved = github({ dryRun: false })
      assert.strictEqual((yield* resolved.run((t) => t.repository)).result, 'me/mine')
      yield* resolved.run((t) => t.openPullRequests({ repo: 'o/r', base: 'main', prefix: 'candidate/' }))
      assert.deepStrictEqual(resolved.asked, ['pr list o/r main head:candidate/'])
    }),
  )

  it.effect('writes go to gh; a dry run says the gh command line and its stdin, and writes nothing', () =>
    Effect.gen(function* () {
      const live = github({ dryRun: false })
      yield* live.run((t) => t.comment({ repo: 'o/r', number: 80, body: 'b' }))
      yield* live.run((t) => t.update({ repo: 'o/r', id: 7, body: 'b' }))
      assert.deepStrictEqual(live.asked, ['pr comment 80 --repo o/r', 'api PATCH repos/o/r/issues/comments/7'])
      const dry = github({ dryRun: true })
      const update = yield* dry.run((t) => t.update({ repo: 'o/r', id: 7, body: 'two words' }))
      assert.strictEqual(
        update.out,
        '[dry-run] gh api -X PATCH repos/o/r/issues/comments/7 --input -\n[dry-run] stdin:\n{"body":"two words"}',
      )
      const comment = yield* dry.run((t) => t.comment({ repo: 'o/r', number: 80, body: 'The retrospective' }))
      assert.strictEqual(
        comment.out,
        '[dry-run] gh pr comment 80 --repo o/r --body-file -\n[dry-run] stdin:\nThe retrospective',
      )
      assert.deepStrictEqual(dry.asked, [])
    }),
  )

  it.effect("gh's failure is a RetroFailed with gh's message", () =>
    Effect.gen(function* () {
      const failure = yield* Effect.flatMap(RetroThread, (t) =>
        t.openPullRequests({ repo: 'o/r', base: 'main', prefix: 'candidate/' }),
      ).pipe(
        Effect.provide(
          RetroThreadGitHub({ dryRun: false }).pipe(
            Layer.provide(
              Gh.memory({
                openPullRequests: () => Effect.fail(new GhError({ args: ['pr', 'list'], output: 'HTTP 502' })),
              }),
            ),
          ),
        ),
        Effect.flip,
      )
      assert.deepStrictEqual([failure._tag, failure.message], ['RetroFailed', 'gh pr list failed: HTTP 502'])
    }),
  )
})
