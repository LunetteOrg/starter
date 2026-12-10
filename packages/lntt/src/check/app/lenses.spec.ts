import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { checkWorld } from '../../testing/check.ts'
import type { Result } from '../domain/results.ts'
import { lensResults } from './lenses.ts'

const texts = {
  'docs/adr/README.md': '# Decisions\n\n| [storage](./storage.md) |\n',
  'docs/adr/storage.md': '# Storage\n\nData lives in Postgres.\n',
  'src/app.ts': 'export const answer = 42\n',
  'test/app.test.ts': "import '../src/app.ts'\n",
}
const data = {
  recording: { logs: { adr: { path: 'docs/adr', index: 'docs/adr/README.md' } } },
  tests: { levels: [{ name: 'unit', files: ['test/*.test.ts'] }] },
}

describe('the areas lntt review reads', () => {
  it.effect('each lens named after an area gets its results as JSON, from one reading of the project', () =>
    Effect.gen(function* () {
      const world = checkWorld({ texts, changes: { files: [], lines: new Map([['src/app.ts', new Set([1])]]) } })
      const found = yield* lensResults(['decisions', 'tests'], {
        root: '/repo',
        data,
        base: 'last',
        attrs: 'merge-base',
      }).pipe(Effect.provide(world.layer))
      assert.deepStrictEqual(Object.keys(found), ['decisions', 'tests'])
      const results = (area: string) =>
        (found[area] as string)
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line) as Result)
      assert.deepStrictEqual(
        results('decisions')
          .slice(0, 2)
          .map((r) => `${r.status} ${r.area}/${r.check}`),
        ['PASS decisions/index', 'PASS decisions/references'],
      )
      assert.deepStrictEqual([...new Set(results('tests').map((r) => r.check))], ['levels', 'focus', 'rules'])
      // The project is read once, and the marking is the round's merge base, not the commit it reads from.
      assert.deepStrictEqual(world.attrs, ['merge-base'])
      assert.deepStrictEqual(world.changes, ['files last merge-base', 'lines last merge-base'])
    }),
  )
})
