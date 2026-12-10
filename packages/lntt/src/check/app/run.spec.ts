import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { type CheckWorld, checkWorld } from '../../testing/check.ts'
import { SYNCED } from '../../testing/package.ts'
import type { Result } from '../domain/results.ts'
import { type CheckCommand, checkResults } from './run.ts'

const data = {
  recording: { logs: { adr: { path: 'docs/adr', index: 'docs/adr/README.md' } } },
  delivery: { candidate: { prefix: 'candidate/' } },
}
const PROJECT = {
  'docs/adr/README.md': '# Decisions\n\n| [storage](./storage.md) |\n',
  'docs/adr/storage.md': '# Storage\n\nData lives in Postgres.\n',
  'src/app.ts': '// Where data lives: docs/adr/storage.md\nexport const answer = 42\n',
}

// The results of `command` over the project, its branch's pull request included.
const check = (command: CheckCommand, world: CheckWorld = {}) =>
  checkResults(command).pipe(Effect.provide(checkWorld({ texts: PROJECT, config: { data }, ...world }).layer))

const statuses = (found: Result[]) => found.map((r) => `${r.status} ${r.area}/${r.check}`)

describe('the results of lntt check', () => {
  it.effect('alone runs every area, in order', () =>
    Effect.gen(function* () {
      const found = yield* check({ kind: 'all' })
      assert.deepStrictEqual(
        [...new Set(found.map((r) => r.area))],
        ['agents-md', 'skills', 'plugin', 'workflows', 'decisions', 'tests', 'body'],
      )
      assert.deepStrictEqual(
        found.filter((r) => r.status === 'FAIL'),
        [],
      )
    }),
  )

  it.effect('the plugin and workflows areas fail on what lntt sync has not written', () =>
    Effect.gen(function* () {
      const marked = 'name: CI\njobs:\n  ci:\n    env:\n      AUTOMATED: \'["x"]\' # lntt sync: delivery.automated\n'
      const texts = { ...PROJECT, '.claude/settings.json': '{}\n', '.github/workflows/ci.yml': marked }
      assert.deepStrictEqual(statuses(yield* check({ kind: 'area', area: 'plugin' }, { texts })), [
        'FAIL plugin/settings',
        'FAIL plugin/settings',
        'FAIL plugin/settings',
      ])
      assert.deepStrictEqual(
        (yield* check({ kind: 'area', area: 'workflows' }, { texts })).map((r) => `${r.status} ${r.path}:${r.line}`),
        ['FAIL .github/workflows/ci.yml:5'],
      )
    }),
  )

  it.effect('the files every area reads leave out the stubs of the shared skills and a nested project', () =>
    Effect.gen(function* () {
      const texts = {
        ...PROJECT,
        '.claude/skills/review/SKILL.md': `${SYNCED['.claude/skills/review/SKILL.md']}Cites docs/adr/gone.md.\n`,
        'templates/web/.agents/config.jsonc': '{}',
        'templates/web/README.md': 'Its own docs/adr/storage-two.md.\n',
      }
      const found = yield* check({ kind: 'area', area: 'decisions' }, { texts })
      assert.deepStrictEqual(
        found.filter((r) => r.status === 'FAIL'),
        [],
      )
    }),
  )

  it.effect('decisions numbers reads the files named, one that is not among the project’s files too', () =>
    Effect.gen(function* () {
      const texts = {
        ...PROJECT,
        'templates/web/.agents/config.jsonc': '{}',
        'templates/web/README.md': '# Web\n\nIt starts in 40 ms.\n',
      }
      const command = { kind: 'area', area: 'decisions', check: 'numbers', files: ['templates/web/README.md'] } as const
      const found = yield* check({ ...command, files: [...command.files] }, { texts })
      assert.deepStrictEqual(
        found.map((r) => `${r.status} ${r.path}:${r.line}`),
        ['INFO templates/web/README.md:3'],
      )
    }),
  )

  it.effect('a project whose files cannot be listed is checked for what needs none of them', () =>
    Effect.gen(function* () {
      const unlisted = 'git cannot list the files of /repo: lntt check reads a git repository'
      const found = yield* check({ kind: 'all' }, { config: { data: {} }, unlisted })
      assert.deepStrictEqual(
        statuses(found).filter((s) => /decisions|tests/.test(s)),
        ['NOT RUN decisions/structure', 'NOT RUN tests/levels'],
      )
      const error = yield* Effect.flip(check({ kind: 'area', area: 'decisions' }, { unlisted }))
      assert.deepStrictEqual([error._tag, error.message], ['CheckFailed', unlisted])
    }),
  )

  it.effect('a skill of the package that gives no stub: the skills area cannot run', () =>
    Effect.gen(function* () {
      const skills = { review: { folder: '/lntt/skills/review', text: '# Review\n' } }
      const error = yield* Effect.flip(check({ kind: 'area', area: 'skills' }, { skills }))
      assert.deepStrictEqual(
        [error._tag, error.message],
        ['CheckFailed', 'skills/review/SKILL.md of @lntt/lntt has no frontmatter'],
      )
    }),
  )

  it.effect('the vendored marking is read from the base, and from the working tree with none', () =>
    Effect.gen(function* () {
      const world = checkWorld({ texts: PROJECT, config: { data }, changes: { files: [] } })
      const run = (command: CheckCommand) => checkResults(command).pipe(Effect.provide(world.layer))
      yield* run({ kind: 'all', base: 'main' })
      yield* run({ kind: 'area', area: 'decisions', base: 'main' })
      yield* run({ kind: 'all' })
      // One reading of the project for each run.
      assert.deepStrictEqual(world.attrs, ['main', 'main', undefined])
    }),
  )

  it.effect('body reads the body where the command says', () =>
    Effect.gen(function* () {
      const found = yield* check({ kind: 'area', area: 'body', check: '-', body: 'stdin' }, { stdin: 'no block' })
      assert.deepStrictEqual(statuses(found), ['FAIL body/retrospective', 'PASS body/findings'])
      assert.match(found[0]?.message ?? '', /^stdin: /)
    }),
  )
})

describe('lntt check cite', () => {
  it.effect('says what is on each line; a line or a file that is not there fails', () =>
    Effect.gen(function* () {
      const found = yield* check({
        kind: 'cite',
        anchors: ['src/app.ts:2', 'src/app.ts:2-3', 'src/app.ts:9', 'src/nope.ts:1', '../outside.ts:1', 'docs/adr:1'],
      })
      assert.deepStrictEqual(
        found.map((x) => `${x.status} ${x.path}:${x.line} ${x.message}`),
        [
          'PASS src/app.ts:2 export const answer = 42',
          'PASS src/app.ts:2 export const answer = 42',
          'FAIL src/app.ts:9 no line 9: the file has 2 lines',
          'FAIL src/nope.ts:1 no such file',
          'FAIL ../outside.ts:1 no such file',
          'FAIL docs/adr:1 no such file',
        ],
      )
    }),
  )
})
