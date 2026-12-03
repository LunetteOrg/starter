import { assert, describe, it } from '@effect/vitest'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { ChildProcessSpawner } from 'effect/process'
import * as Stdio from 'effect/Stdio'
import * as Terminal from 'effect/Terminal'
import * as TestConsole from 'effect/testing/TestConsole'
import schema from '../../../schema/config.schema.json' with { type: 'json' }
import { Git, GitError } from '../../platform/git.ts'
import { WorkingDir } from '../../ports/working-dir.ts'
import { memoryFileSystem } from '../../testing/file-system.ts'
import { ProjectConfigFiles } from '../adapters/files.ts'
import { OperatorProfileFiles } from '../adapters/operator-files.ts'
import { ConfigLayer, config as commands } from './config.ts'

// The configuration's commands over Command.runWith, on the file-system adapters over a file
// system in memory given through ConfigLayer, in the WorkingDir /project: what each prints and
// its exit code as src/main.ts gives it (2 for a usage error, 1 with the message for a failure).

// What effect/cli asks of the machine to parse and print, none of it reached by these commands.
const CliTest = Layer.mergeAll(
  FileSystem.layerNoop({}),
  Path.layer,
  Stdio.layerTest({}),
  Layer.succeed(Terminal.Terminal)(
    Terminal.make({
      columns: Effect.succeed(80),
      rows: Effect.succeed(24),
      size: Effect.die('unused'),
      readInput: Effect.die('unused'),
      readLine: Effect.die('unused'),
      display: () => Effect.void,
    }),
  ),
  Layer.succeed(ChildProcessSpawner.ChildProcessSpawner)(ChildProcessSpawner.make(() => Effect.die('unused'))),
)

const lnttCommand = Command.make('lntt').pipe(Command.withSubcommands([...commands]))

// A command as the old parser gave it, for the cases below.
type ConfigCommand =
  | { kind: 'path' }
  | { kind: 'validate' }
  | { kind: 'get'; key: string }
  | { kind: 'set'; key: string; value: unknown }
  | { kind: 'operator'; show: 'profile' | 'sources' | { key: string } }

const argsOf = (parsed: ConfigCommand): string[] => {
  switch (parsed.kind) {
    case 'path':
    case 'validate':
      return [parsed.kind]
    case 'get':
      return ['get', parsed.key]
    case 'set':
      return ['set', parsed.key, JSON.stringify(parsed.value)]
    case 'operator':
      if (parsed.show === 'profile') return ['operator']
      if (parsed.show === 'sources') return ['operator', 'sources']
      return ['operator', 'get', parsed.show.key]
  }
}

const ROOT = '/project'
const CONFIG = `${ROOT}/.agents/config.jsonc`
const HOME = '/home/me'

// `lntt <args>` on a project whose configuration is `config` (null: none): its exit code, stdout
// and stderr.
const run = (
  args: string[],
  config: string | null,
  files: Record<string, string> = {},
  git: Layer.Layer<Git> = Git.memory({}),
) => {
  const fs = memoryFileSystem({ dirs: [ROOT, HOME] })
  const layer = Layer.mergeAll(ProjectConfigFiles, OperatorProfileFiles(HOME)).pipe(
    Layer.provide(Layer.mergeAll(fs.layer, Path.layer, git)),
  )
  return Effect.gen(function* () {
    if (config !== null) yield* fs.put(CONFIG, config)
    for (const [path, text] of Object.entries(files)) yield* fs.put(path, text)
    const failed = yield* Effect.flip(Command.runWith(lnttCommand, { version: 'test' })(args)).pipe(Effect.option)
    const error = failed._tag === 'Some' ? failed.value : null
    const out = (yield* TestConsole.logLines).join('\n')
    const said = (yield* TestConsole.errorLines).join('\n')
    if (error === null) return { code: 0, out, err: said }
    if (CliError.isCliError(error)) return { code: 2, out, err: said, usage: error }
    return { code: 1, out, err: [said, error.message].filter(Boolean).join('\n') }
  }).pipe(
    Effect.provideService(ConfigLayer, layer),
    Effect.provideService(WorkingDir, ROOT),
    Effect.provide(Layer.mergeAll(CliTest, Layer.fresh(TestConsole.layer))),
  )
}

// One run of a configuration command, given as the old parser gave it.
const lntt = (
  parsed: ConfigCommand,
  config: string | null,
  files: Record<string, string> = {},
  git: Layer.Layer<Git> = Git.memory({}),
) => Effect.map(run(argsOf(parsed), config, files, git), ({ code, out, err }) => ({ code, out, err }))

const get = (key: string, config: string) => lntt({ kind: 'get', key }, config)
const validate = (config: string) => lntt({ kind: 'validate' }, config)

describe("the project's phase", () => {
  it.effect('development or production, read with lntt get; any other value does not validate', () =>
    Effect.gen(function* () {
      for (const phase of ['development', 'production']) {
        const run = yield* get('project.phase', `{ "project": { "phase": "${phase}" } }`)
        assert.deepStrictEqual([run.code, JSON.parse(run.out)], [0, phase])
      }
      const section = yield* get('project', `{ "project": { "phase": "development" } }`)
      assert.deepStrictEqual(JSON.parse(section.out), { phase: 'development' }, 'the section reads as it is written')
      const beta = yield* get('project.phase', `{ "project": { "phase": "beta" } }`)
      assert.strictEqual(beta.code, 1)
      assert.match(beta.err, /^lntt get: [\s\S]*\/project\/phase/)
    }),
  )

  it.effect(
    'a missing key, or a missing section, is production: no project loses a check unless its team says so',
    () =>
      Effect.gen(function* () {
        for (const config of ['{ "recording": { "logs": {} } }', `{ "project": {} }`]) {
          const run = yield* get('project.phase', config)
          assert.deepStrictEqual([run.code, JSON.parse(run.out)], [0, 'production'], config)
        }
      }),
  )

  it.effect(
    'only project.phase reads its default: another missing key, one with a default in the schema too, exits 1',
    () =>
      Effect.gen(function* () {
        assert.strictEqual(schema.properties.board.properties.provider.default, 'github')
        const run = yield* get('board.provider', `{ "board": {} }`)
        assert.strictEqual(run.code, 1)
        assert.match(run.err, /^lntt get: no board\.provider in the configuration$/)
      }),
  )
})

describe('lntt validate', () => {
  it.effect('a warningRounds not below maxRounds validates, with a warning that no round blocks on blockers only', () =>
    Effect.gen(function* () {
      const warned = yield* validate('{ "delivery": { "review": { "maxRounds": 3, "warningRounds": 3 } } }')
      assert.strictEqual(warned.code, 0, warned.err)
      assert.strictEqual(
        warned.err,
        'lntt validate: warning: delivery.review.warningRounds (3) is not below delivery.review.maxRounds (3): no round blocks on blockers only',
      )
      const quiet = yield* validate('{ "delivery": { "review": { "maxRounds": 3, "warningRounds": 2 } } }')
      assert.deepStrictEqual([quiet.code, quiet.err], [0, ''])
    }),
  )

  it.effect('delivery.review.stateDir is a path; anything else does not validate', () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* validate('{ "delivery": { "review": { "stateDir": ".git/review" } } }')).code, 0)
      for (const bad of ['3', '""', 'false']) {
        const run = yield* validate(`{ "delivery": { "review": { "stateDir": ${bad} } } }`)
        assert.strictEqual(run.code, 1, bad)
        assert.match(run.err, /stateDir/, bad)
      }
    }),
  )

  it.effect('a value that names no entry of its list exits 1 with the reason, the file named', () =>
    Effect.gen(function* () {
      const run = yield* validate(
        '{ "board": { "issueTypes": { "parents": ["Feature"], "children": ["Bug"], "standalone": ["Feature"] } } }',
      )
      assert.strictEqual(run.code, 1)
      assert.match(
        run.err,
        /^lntt validate: \/project\/\.agents\/config\.jsonc: a value names no entry of its list:\n {2}\S/,
      )
      assert.match(run.err, /board\.issueTypes\.standalone is "Feature", not one of: Bug/)
    }),
  )
})

describe('the other commands', () => {
  it.effect('path, set and operator with no profile', () =>
    Effect.gen(function* () {
      const recording = '{ "recording": { "logs": {} } }'
      assert.strictEqual((yield* lntt({ kind: 'path' }, '{}')).out, CONFIG)
      assert.deepStrictEqual(yield* lntt({ kind: 'set', key: 'recording.language', value: 'it' }, recording), {
        code: 0,
        out: '',
        err: '',
      })
      const refused = yield* lntt({ kind: 'set', key: 'recording.language', value: 7 }, recording)
      assert.strictEqual(refused.code, 1)
      assert.match(refused.err, /^lntt set: .*does not match the schema/)
      assert.strictEqual((yield* lntt({ kind: 'operator', show: 'profile' }, '{}')).out, '{"role":"developer"}')
      const missing = yield* lntt({ kind: 'operator', show: { key: 'handle' } }, '{}')
      assert.deepStrictEqual([missing.code, missing.err], [1, 'lntt operator get: no handle in the configuration'])
    }),
  )
})

describe('with no configuration', () => {
  it.effect('path, get and validate say so on stderr and exit 1', () =>
    Effect.gen(function* () {
      for (const parsed of [{ kind: 'path' }, { kind: 'get', key: 'project' }, { kind: 'validate' }] as const) {
        const run = yield* lntt(parsed, null)
        assert.deepStrictEqual(
          run,
          {
            code: 1,
            out: '',
            err: `lntt ${parsed.kind}: no .agents/config.jsonc or .agents/config.yml in /project or above`,
          },
          parsed.kind,
        )
      }
    }),
  )
})

describe('the operator', () => {
  it.effect('sources lists the profiles read, one per line; none with no profile', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* lntt({ kind: 'operator', show: 'sources' }, null), { code: 0, out: '', err: '' })
      const global = `${HOME}/.agents/operator.yml`
      const run = yield* lntt({ kind: 'operator', show: 'sources' }, null, { [global]: 'handle: ada\n' })
      assert.deepStrictEqual(run, { code: 0, out: global, err: '' })
    }),
  )

  it.effect('workspace.viewers and workspace.browsers, removed in 0.6.5, fail with what to do', () =>
    Effect.gen(function* () {
      const global = `${HOME}/.agents/operator.yml`
      const run = yield* lntt({ kind: 'operator', show: 'profile' }, null, {
        [global]: 'workspace:\n  viewers: [orca]\n  browsers: [chrome]\n',
      })
      assert.strictEqual(run.code, 1)
      assert.include(
        run.err,
        '/workspace workspace.viewers was removed in 0.6.5, with lntt viewer that read it: delete it',
      )
      assert.include(
        run.err,
        '/workspace workspace.browsers was removed in 0.6.5, with lntt browser that read it: delete it',
      )
    }),
  )
})

describe('git that cannot start', () => {
  it.effect('is said on stderr, exit 1', () =>
    Effect.gen(function* () {
      const run = yield* lntt(
        { kind: 'operator', show: 'profile' },
        null,
        {},
        Git.memory({
          commonDir: Effect.succeed('/main/.git'),
          originUrl: Effect.fail(new GitError({ args: ['remote', 'get-url', 'origin'], output: 'spawn git ENOENT' })),
        }),
      )
      assert.deepStrictEqual(run, {
        code: 1,
        out: '',
        err: 'lntt operator: git remote get-url origin failed: spawn git ENOENT',
      })
    }),
  )
})

describe('a delivery.review the schema accepts and lntt review refuses', () => {
  it.effect('validates with no warning: it is the first round that refuses it', () =>
    Effect.gen(function* () {
      const run = yield* validate(
        '{ "delivery": { "review": { "reviewers": { "custom": { "with": [{ "kind": "claude", "model": "sonnet" }] } } } } }',
      )
      assert.deepStrictEqual([run.code, run.err], [0, ''])
    }),
  )
})

describe('a usage error', () => {
  it.effect('a missing key, a value that is not JSON, an unknown subcommand: exit 2', () =>
    Effect.gen(function* () {
      const recording = '{ "recording": { "language": "en" } }'
      assert.strictEqual((yield* run(['get'], recording)).code, 2)
      const notJson = yield* run(['set', 'recording.language', 'it'], recording)
      assert.strictEqual(notJson.code, 2)
      const errors = (notJson.usage as CliError.ShowHelp).errors.map((error) => error.message).join('\n')
      assert.match(errors, /it is not JSON \(a string needs quotes: '"it"'\)/)
      assert.strictEqual((yield* run(['operator', 'list'], recording)).code, 2)
    }),
  )

  it.effect('set takes JSON: a quoted string is set, a number the schema rejects exits 1', () =>
    Effect.gen(function* () {
      const quoted = yield* run(['set', 'project.phase', '"development"'], '{}')
      assert.deepStrictEqual(quoted, { code: 0, out: '', err: '' }, quoted.err)
      const refused = yield* run(['set', 'project.phase', '7'], '{}')
      assert.strictEqual(refused.code, 1)
      assert.match(refused.err, /^lntt set: .*does not match the schema/)
    }),
  )
})
