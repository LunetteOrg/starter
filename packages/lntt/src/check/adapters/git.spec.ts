import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { Git, GitError } from '../../platform/git.ts'
import { filesAt } from '../../testing/fixtures.ts'
import { Changes } from '../ports/changes.ts'
import { ChangesGit } from './git.ts'

const ROOT = '/repo'

const on = (git: Partial<Git['Service']>, texts: Record<string, string> = {}) =>
  ChangesGit.pipe(Layer.provide(Layer.mergeAll(Git.memory(git), filesAt(ROOT, texts).layer, Path.layer)))

describe('ChangesGit', () => {
  it.effect('the added lines read the vendored marking from attrs, else from the base, new files included', () =>
    Effect.gen(function* () {
      const asked: string[] = []
      const layer = on(
        {
          addedFrom: (dir, base, attrs) => {
            asked.push(`addedFrom ${dir} ${base} ${attrs}`)
            return Effect.succeed('+++ b/src/a.ts\n@@ -3 +3,2 @@\n+x\n+y\n')
          },
          listFiles: (dir, list = {}) => {
            asked.push(`listFiles ${dir} others=${list.others} ${list.attrs}`)
            return Effect.succeed(['new.ts', 'gone.ts'])
          },
        },
        { 'new.ts': 'one\ntwo' },
      )
      const run = (attrs?: string) =>
        Effect.flatMap(Changes, (changes) => changes.lines(ROOT, 'last', attrs)).pipe(Effect.provide(layer))
      assert.deepStrictEqual(
        [...(yield* run('merge-base'))].map(([file, lines]) => [file, [...lines]]),
        [
          ['new.ts', [1, 2]],
          ['src/a.ts', [3, 4]],
        ],
      )
      yield* run()
      // The untracked files count as added only when listFiles is asked for them (others).
      assert.deepStrictEqual(asked, [
        `addedFrom ${ROOT} last merge-base`,
        `listFiles ${ROOT} others=true merge-base`,
        `addedFrom ${ROOT} last last`,
        `listFiles ${ROOT} others=true last`,
      ])
    }),
  )

  it.effect('a base git cannot diff from fails, naming it', () =>
    Effect.gen(function* () {
      const refused = Effect.fail(new GitError({ args: ['diff'], output: 'fatal: bad revision' }))
      const error = yield* Effect.flatMap(Changes, (changes) => Effect.flip(changes.lines(ROOT, 'nowhere'))).pipe(
        Effect.provide(on({ addedFrom: () => refused })),
      )
      assert.strictEqual(error.message, 'git diff nowhere failed in /repo: is nowhere a ref of this repository?')
    }),
  )

  it.effect('the files changed from the merge base; a base that does not resolve gives none', () =>
    Effect.gen(function* () {
      const asked: string[] = []
      const files = (answer: string | null, attrs?: string) =>
        Effect.flatMap(Changes, (changes) => changes.files(ROOT, 'main', attrs)).pipe(
          Effect.provide(
            on({
              nameStatus: (_dir, range, from) => {
                asked.push(`${range} ${from}`)
                return Effect.succeed(answer)
              },
            }),
          ),
        )
      assert.deepStrictEqual(yield* files('M\tdocs/a.md\n'), [{ status: 'M', path: 'docs/a.md', from: null }])
      assert.strictEqual(yield* files(null, 'merge-base'), null)
      assert.deepStrictEqual(asked, ['main...HEAD main', 'main...HEAD merge-base'])
    }),
  )
})
