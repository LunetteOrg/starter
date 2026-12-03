import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { ISSUE_77, NO_SLUG, world } from '../../testing/branch.ts'
import { printName } from './name.ts'

describe('printName', () => {
  it.effect('from an issue: its type, its number, a slug of its title', () =>
    Effect.gen(function* () {
      const w = world()
      w.issues[77] = ISSUE_77
      const r = yield* w.run(printName({ issue: 77 }))
      assert.deepStrictEqual([r.error, r.out], [null, 'feat/77/branch-names-follow-type'])
    }),
  )

  it.effect('--type and --slug override what the issue says', () =>
    Effect.gen(function* () {
      const w = world()
      w.issues[77] = ISSUE_77
      const r = yield* w.run(printName({ issue: 77, type: 'chore', slug: 'orca-names' }))
      assert.deepStrictEqual([r.error, r.out], [null, 'chore/77/orca-names'])
    }),
  )

  it.effect('a title with nothing to slug is a failure that says to give --slug', () =>
    Effect.gen(function* () {
      const w = world()
      w.issues[12] = NO_SLUG
      const r = yield* w.run(printName({ issue: 12 }))
      assert.match(r.error ?? '', /slug.*; give --slug \(or --type\)$/)
      assert.strictEqual(r.out, '')
    }),
  )

  it.effect('an issue that cannot be read is its failure', () =>
    Effect.gen(function* () {
      const r = yield* world().run(printName({ issue: 404 }))
      assert.strictEqual(r.error, 'gh api repos/{owner}/{repo}/issues/404 failed: HTTP 404')
    }),
  )

  it.effect('without an issue, --type and --slug give type/no-issue/slug', () =>
    Effect.gen(function* () {
      const r = yield* world().run(printName({ issue: null, type: 'docs', slug: 'readme-fix' }))
      assert.deepStrictEqual([r.error, r.out], [null, 'docs/no-issue/readme-fix'])
    }),
  )

  // docs/process/delivery.md: a slug is one to four lower-case words joined by `-`.
  it.effect('a slug of four lower-case words is a valid name, one of five or not lower-case is not', () =>
    Effect.gen(function* () {
      const four = yield* world().run(printName({ issue: null, type: 'docs', slug: 'a-b-c-d' }))
      assert.deepStrictEqual([four.error, four.out], [null, 'docs/no-issue/a-b-c-d'])
      const five = yield* world().run(printName({ issue: null, type: 'docs', slug: 'a-b-c-d-e' }))
      assert.match(five.error ?? '', /slug a-b-c-d-e is not 1 to 4 lower-case words joined by -/)
      const upper = yield* world().run(printName({ issue: null, type: 'docs', slug: 'Not A Slug' }))
      assert.match(upper.error ?? '', /^docs\/no-issue\/Not A Slug is not a valid name: slug Not A Slug is not 1 to 4/)
    }),
  )

  it.effect("a type the project's delivery.branches.types does not list is not a valid name", () =>
    Effect.gen(function* () {
      const w = world()
      w.config = { delivery: { branches: { types: ['feat'] } } }
      const r = yield* w.run(printName({ issue: null, type: 'docs', slug: 'x' }))
      assert.match(r.error ?? '', /^docs\/no-issue\/x is not a valid name: type docs is not one of feat/)
    }),
  )
})
