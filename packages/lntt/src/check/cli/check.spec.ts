import { assert, describe, it } from '@effect/vitest'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as TestConsole from 'effect/testing/TestConsole'
import { type DocumentQuery, PendingQuery } from '../../ports/document.ts'
import { type CheckWorld, checkWorld } from '../../testing/check.ts'
import { CliTest } from '../../testing/cli.ts'
import { CheckLayer, checkCommand } from './check.ts'

const data = { recording: { logs: { adr: { path: 'docs/adr', index: 'docs/adr/README.md' } } } }
const PROJECT = {
  'docs/adr/README.md': '# Decisions\n\n| [storage](./storage.md) |\n',
  'docs/adr/storage.md': '# Storage\n\nData lives in Postgres.\n',
  'src/app.ts': 'export const answer = 42\n',
}

// `lntt check <args>` over the project in memory: its exit code (2 a usage error, 1 another
// failure), stdout, stderr with the failure's message as src/main.ts prints it, and the query left.
const lntt = (args: string[], given: CheckWorld = {}) => {
  const world = checkWorld({ texts: PROJECT, config: { data }, ...given })
  const pending: { query: DocumentQuery | null } = { query: null }
  return Effect.gen(function* () {
    const failure = yield* Effect.flip(Command.runWith(checkCommand, { version: 'test' })(args)).pipe(Effect.option)
    const error = failure._tag === 'Some' ? failure.value : null
    const usage = error !== null && CliError.isCliError(error)
    const said = error === null || usage ? [] : [error.message]
    return {
      code: error === null ? 0 : usage ? 2 : 1,
      out: (yield* TestConsole.logLines).join('\n'),
      err: [...(yield* TestConsole.errorLines), ...said].join('\n'),
      // What effect/cli found wrong, printed by src/main.ts's presenter.
      usage: usage
        ? JSON.stringify(error, (_key, value) =>
            value instanceof Error ? { ...value, message: value.message } : value,
          )
        : '',
      query: pending.query,
      world,
    }
  }).pipe(
    Effect.provideService(CheckLayer, world.layer),
    Effect.provideService(PendingQuery, pending),
    Effect.provide(Layer.mergeAll(CliTest, Layer.fresh(TestConsole.layer))),
  )
}

describe('lntt check: what it prints and its exit code', () => {
  it.effect('every area, then the counts, exit 0; a FAIL exits 1 with nothing on stderr', () =>
    Effect.gen(function* () {
      const passing = yield* lntt([])
      assert.deepStrictEqual([passing.code, passing.err], [0, ''])
      assert.match(passing.out, /^lntt check: \d+ PASS, 0 FAIL, \d+ NOT RUN$/m)
      const failing = yield* lntt(['--json'], { texts: { ...PROJECT, 'AGENTS.md': '# Ours\n' } })
      assert.deepStrictEqual([failing.code, failing.err], [1, ''])
      const printed = failing.out.split('\n')
      assert.ok(printed.every((line) => line.startsWith('{')))
      assert.deepStrictEqual(JSON.parse(printed[0] as string), {
        area: 'agents-md',
        check: 'block',
        status: 'FAIL',
        path: 'AGENTS.md',
        line: null,
        message:
          'the managed block is missing or edited; run pnpm exec lntt sync (edit agents/block.md of @lntt/lntt, not the block)',
      })
    }),
  )

  it.effect('with a query nothing is printed: the document and the code the results give are left to run', () =>
    Effect.gen(function* () {
      const green = yield* lntt(['decisions', '--query', '.status'])
      assert.deepStrictEqual([green.code, green.out], [0, ''])
      assert.deepStrictEqual(
        { ...green.query, input: '' },
        { input: '', expression: '.status', json: false, command: 'lntt check', code: 0 },
      )
      assert.match(green.query?.input ?? '', /^\{"area":"decisions"/)
      const red = yield* lntt(['cite', 'src/app.ts:9', '--json', '--query', '.message'])
      assert.deepStrictEqual([red.query?.code, red.query?.json], [1, true])
    }),
  )

  it.effect('the shared flags are read before and after the area', () =>
    Effect.gen(function* () {
      for (const args of [
        ['--base', 'main', '--json', 'decisions', 'structure'],
        ['decisions', '--base', 'main', 'structure', '--json'],
        ['decisions', 'structure', '--json', '--base', 'main'],
      ]) {
        const run = yield* lntt(args, { changes: { files: [] } })
        assert.strictEqual(run.code, 0, run.err)
        assert.match(run.out, /^\{/, args.join(' '))
        assert.deepStrictEqual(run.world.attrs, ['main'], args.join(' '))
      }
    }),
  )

  it.effect('each check runs alone; board-refs and numbers take files', () =>
    Effect.gen(function* () {
      const checks = (args: string[], world: CheckWorld = {}) =>
        Effect.map(lntt([...args, '--json'], world), (run) => [
          ...new Set(run.out.split('\n').map((line) => `${JSON.parse(line).area}/${JSON.parse(line).check}`)),
        ])
      assert.deepStrictEqual(yield* checks(['workflows', 'automated']), ['workflows/automated'])
      assert.deepStrictEqual(yield* checks(['tests', 'focus']), ['tests/focus'])
      assert.deepStrictEqual(yield* checks(['decisions', 'board-refs', 'docs/adr/storage.md']), [
        'decisions/board-refs',
      ])
      assert.deepStrictEqual(yield* checks(['decisions', 'numbers', 'docs/adr/nope.md']), ['decisions/figures'])
      assert.deepStrictEqual(yield* checks(['body', 'template']), ['body/template'])
      assert.deepStrictEqual(yield* checks(['body', '-'], { stdin: 'x' }), ['body/retrospective', 'body/findings'])
    }),
  )

  it.effect('body reads the pull request named, or the current branch’s', () =>
    Effect.gen(function* () {
      const pulls = { 7: { body: 'x', headRefName: 'feat/7/x' }, 12: { body: 'y', headRefName: 'feat/12/y' } }
      assert.deepStrictEqual((yield* lntt(['body', '--pr', '12'], { pulls, current: 7 })).world.pulls, [12])
      assert.deepStrictEqual((yield* lntt(['body'], { pulls, current: 7 })).world.pulls, [undefined])
    }),
  )

  it.effect('a check that cannot run, and a configuration that does not hold, are one line, exit 1', () =>
    Effect.gen(function* () {
      const said = (args: string[], world: CheckWorld) =>
        Effect.map(lntt(args, world), ({ code, out, err }) => ({ code, out, err }))
      assert.deepStrictEqual(yield* said(['decisions'], { unlisted: 'git cannot list the files' }), {
        code: 1,
        out: '',
        err: 'lntt: error: git cannot list the files',
      })
      assert.deepStrictEqual(yield* said(['body', '-'], { stdin: { unread: 'EISDIR: a directory' } }), {
        code: 1,
        out: '',
        err: 'lntt: error: EISDIR: a directory',
      })
      assert.deepStrictEqual(yield* said([], { config: { data: null } }), {
        code: 1,
        out: '',
        err: 'lntt: no .agents/config.jsonc',
      })
      assert.deepStrictEqual(yield* said([], { config: { data, invalid: 'tests must be object' } }), {
        code: 1,
        out: '',
        err: 'lntt: tests must be object',
      })
    }),
  )
})

describe('lntt check: usage errors, exit 2, before any configuration is read', () => {
  it.effect('an unknown area, check or flag, a file to a check that takes none, a base that is no ref', () =>
    Effect.gen(function* () {
      for (const [args, why] of [
        [['nope'], /nope/],
        [['decisions', 'nope'], /nope/],
        [['agents-md', 'AGENTS.md'], /AGENTS\.md/],
        [['--nope'], /nope/],
        [['--base='], /--base '' is not a ref/],
        [['--base=-x'], /--base -x is not a ref/],
        [['decisions', '--base=-x'], /--base -x is not a ref/],
        [['decisions', 'structure', 'docs/adr/storage.md'], /storage\.md/],
        [['tests', 'focus', 'a.ts'], /a\.ts/],
        [['tests', 'touched', '--base=main'], /UnknownSubcommand.*"touched"/],
        [['decisions', 'numbers'], /numbers needs files or --base/],
        [['cite'], /give at least one path:line/],
        [['cite', 'src/app.ts'], /src\/app\.ts is not path:line/],
        [['cite', 'src/app.ts:1', '--base='], /--base '' is not a ref/],
        [['decisions', '--pr=3'], /UnrecognizedOption.*--pr/],
        [['cite', 'a.ts:1', '--pr=3'], /UnrecognizedOption.*--pr/],
        [['body', '-', '--pr=3'], /give --pr <n> or -, not both/],
        [['body', 'template', '--pr=3'], /UnrecognizedOption.*--pr/],
        [['body', '--pr=03'], /--pr takes a number, not 03/],
        [['body', 'nope'], /nope/],
      ] as [string[], RegExp][]) {
        const run = yield* lntt(args, { config: { data: null } })
        assert.strictEqual(run.code, 2, args.join(' '))
        assert.match(`${run.usage}${run.err}`, why, args.join(' '))
      }
    }),
  )
})
