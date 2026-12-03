import { assert, describe, it } from '@effect/vitest'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as TestClock from 'effect/testing/TestClock'
import { Gh, GhError } from '../../platform/gh.ts'
import { Git } from '../../platform/git.ts'
import { GH_TIMEOUT_MS } from '../domain/refs.ts'
import { RefTitles } from '../ports/ref-titles.ts'
import { RefTitlesGitHub } from './github.ts'

// RefTitlesGitHub over gh and git in memory: each issue from `issues` (an Effect: a title, a
// refusal, or one that never ends).
const titles = (
  issues: Record<number, Effect.Effect<{ title: string; url: string }, GhError>> = {},
  git: Parameters<typeof Git.memory>[0] = { remotes: Effect.succeed('remote.origin.url git@github.com:o/r.git') },
  repository: Effect.Effect<string, GhError> = Effect.succeed('O/R'),
) =>
  RefTitlesGitHub.pipe(
    Layer.provide(
      Layer.mergeAll(
        Git.memory(git),
        Gh.memory({
          repository,
          issueLink: ({ number }) =>
            issues[number] ?? Effect.fail(new GhError({ args: ['api'], output: 'gh: Not Found (HTTP 404)' })),
        }),
      ),
    ),
  )

describe('RefTitlesGitHub', () => {
  it.effect('the repository as gh resolves it, as a key; gh failing or answering anything else, none', () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Effect.flatMap(RefTitles, (t) => t.repository).pipe(Effect.provide(titles())), 'o/r')
      const failing = titles({}, {}, Effect.fail(new GhError({ args: ['repo'], output: 'no git remotes found' })))
      assert.strictEqual(yield* Effect.flatMap(RefTitles, (t) => t.repository).pipe(Effect.provide(failing)), null)
      const odd = titles({}, {}, Effect.succeed('not a repository'))
      assert.strictEqual(yield* Effect.flatMap(RefTitles, (t) => t.repository).pipe(Effect.provide(odd)), null)
    }),
  )

  it.effect('gh missing turns the lookups off; a refusal is read by what gh said', () =>
    Effect.gen(function* () {
      const layer = titles({
        1: Effect.fail(new GhError({ args: ['api'], output: 'spawn gh ENOENT', missing: true })),
        2: Effect.fail(new GhError({ args: ['api'], output: 'gh: Bad credentials (HTTP 401)' })),
        3: Effect.fail(new GhError({ args: ['api'], output: 'API rate limit exceeded' })),
        4: Effect.succeed({ title: 'Four', url: 'https://github.com/o/r/issues/4' }),
      })
      const answers = yield* Effect.flatMap(RefTitles, (t) =>
        Effect.forEach(['o/r#1', 'o/r#2', 'o/r#3', 'o/r#4', 'o/r#5'], t.lookUp),
      ).pipe(Effect.provide(layer))
      assert.deepStrictEqual(answers, [
        'off',
        'off',
        'failed',
        { title: 'Four', url: 'https://github.com/o/r/issues/4' },
        'unknown',
      ])
    }),
  )

  it.effect(`a gh that does not answer in ${GH_TIMEOUT_MS} ms: the lookup failed, and its call is interrupted`, () =>
    Effect.gen(function* () {
      let interrupted = 0
      const started = yield* Deferred.make<void>()
      const hanging = Deferred.succeed(started, undefined).pipe(
        Effect.andThen(Effect.never),
        Effect.onInterrupt(() => Effect.sync(() => interrupted++)),
      )
      const fiber = yield* Effect.forkChild(
        Effect.flatMap(RefTitles, (t) => t.lookUp('o/r#3')).pipe(Effect.provide(titles({ 3: hanging }))),
      )
      yield* Deferred.await(started)
      yield* TestClock.adjust(GH_TIMEOUT_MS)
      assert.strictEqual(yield* Fiber.join(fiber), 'failed')
      assert.strictEqual(interrupted, 1)
    }),
  )

  it.effect('remotes git does not give in time are none', () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        Effect.flatMap(RefTitles, (t) => t.remotes).pipe(Effect.provide(titles({}, { remotes: Effect.never }))),
      )
      yield* TestClock.adjust(GH_TIMEOUT_MS)
      assert.strictEqual(yield* Fiber.join(fiber), null)
    }),
  )
})
