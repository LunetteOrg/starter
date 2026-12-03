import { assert, beforeAll, describe, it } from '@effect/vitest'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import * as TestConsole from 'effect/testing/TestConsole'
import { ProjectConfigFiles } from '../../config/adapters/files.ts'
import { PackageDir } from '../../ports/package-dir.ts'
import { WorkingDir } from '../../ports/working-dir.ts'
import { CliTest } from '../../testing/cli.ts'
import { memoryFileSystem } from '../../testing/file-system.ts'
import { PACKAGE, PACKAGE_FILES, SKILLS, stubOf } from '../../testing/package.ts'
import { ProjectFilesFs, ShippedFiles } from '../adapters/files.ts'
import { guide, SyncLayer, sync } from './sync.ts'

const ROOT = '/project'

// One run of `lntt sync` or `lntt guide` through its Command, from the directory `cwd` of a project
// whose files are `files` (null: no configuration): its exit code (2 a usage error, else 1 for a
// failure), stdout, stderr (the lines printed, then the failure's message) and the files after it.
const lntt = (
  args: string[],
  {
    cwd = ROOT,
    files = { '.agents/config.jsonc': '{}' },
  }: { cwd?: string; files?: Record<string, string> | null } = {},
) => {
  const memory = memoryFileSystem({ dirs: [ROOT] })
  for (const [path, text] of Object.entries(PACKAGE_FILES)) memory.files.set(path, { text, mtime: 0 })
  const machine = Layer.mergeAll(memory.layer, Path.layer)
  const layer = Layer.mergeAll(ShippedFiles, ProjectFilesFs, ProjectConfigFiles).pipe(Layer.provide(machine))
  const [name, ...rest] = args
  const command = (name === 'sync' ? sync : guide) as typeof guide
  return Effect.gen(function* () {
    for (const path of Object.keys(PACKAGE_FILES)) yield* memory.dir(path.slice(0, path.lastIndexOf('/')))
    for (const [path, text] of Object.entries(files ?? {})) yield* memory.put(`${ROOT}/${path}`, text)
    const failure = yield* Effect.flip(Command.runWith(command, { version: 'test' })(rest)).pipe(Effect.option)
    const error = failure._tag === 'Some' ? failure.value : null
    const code = error === null ? 0 : CliError.isCliError(error) ? 2 : 1
    const said = error === null || CliError.isCliError(error) ? [] : [error.message]
    return {
      code,
      out: (yield* TestConsole.logLines).join('\n'),
      err: [...(yield* TestConsole.errorLines), ...said].join('\n'),
      text: (path: string) => memory.text(`${ROOT}/${path}`),
    }
  }).pipe(
    Effect.provideService(SyncLayer, layer),
    Effect.provideService(PackageDir, PACKAGE),
    Effect.provideService(WorkingDir, cwd),
    Effect.provide(Layer.mergeAll(CliTest, Layer.fresh(TestConsole.layer))),
  )
}

// The use cases a handler loads with import(), loaded before the specs run.
beforeAll(async () => {
  await Promise.all([import('../app/sync.ts'), import('../app/guide.ts')])
})

describe('lntt sync', () => {
  it.effect('from a subfolder of the project, writes on its root, where its configuration is', () =>
    Effect.gen(function* () {
      const run = yield* lntt(['sync'], {
        cwd: `${ROOT}/packages/x`,
        files: { '.agents/config.jsonc': '{}', 'packages/x/index.ts': '' },
      })
      assert.deepStrictEqual([run.code, run.out, run.err], [0, '', ''])
      assert.strictEqual(run.text('.agents/skills/decisions/SKILL.md'), stubOf('decisions'))
      assert.isString(run.text('AGENTS.md'))
      assert.isString(run.text('.claude/settings.json'))
      assert.isUndefined(run.text('packages/x/AGENTS.md'))
    }),
  )

  it.effect('a clash with a project skill exits 1 in one line, and writes nothing, nor the managed block', () =>
    Effect.gen(function* () {
      const run = yield* lntt(['sync'], {
        files: {
          '.agents/config.jsonc': '{}',
          '.claude/skills/review/SKILL.md': 'our own review\n',
          '.agents/skills/decisions/notes.md': 'ours\n',
        },
      })
      assert.strictEqual(run.code, 1)
      assert.match(
        run.err,
        /^lntt sync: \.agents\/skills\/decisions, \.claude\/skills\/review: a skill of the project's own/,
      )
      assert.notInclude(run.err, '\n')
      assert.isUndefined(run.text('AGENTS.md'))
      assert.isUndefined(run.text('.agents/skills/review/SKILL.md'))
    }),
  )

  it.effect('a configuration that does not validate, or none, exits 1 in one line before anything is written', () =>
    Effect.gen(function* () {
      const invalid = yield* lntt(['sync'], { files: { '.agents/config.jsonc': '{ "nope": 1 }' } })
      assert.strictEqual(invalid.code, 1)
      assert.match(invalid.err, /^lntt sync: \/project\/\.agents\/config\.jsonc does not match the schema/)
      assert.isUndefined(invalid.text('AGENTS.md'))
      const none = yield* lntt(['sync'], { files: null })
      assert.strictEqual(none.code, 1)
      assert.match(none.err, /^lntt sync: no \.agents\/config\.jsonc/)
    }),
  )

  it.effect('takes no argument: a usage error, exit 2, nothing written', () =>
    Effect.gen(function* () {
      const run = yield* lntt(['sync', 'extra'])
      assert.strictEqual(run.code, 2)
      assert.isUndefined(run.text('AGENTS.md'))
    }),
  )
})

describe('lntt guide', () => {
  it.effect('alone lists the shared skills, one per line', () =>
    Effect.gen(function* () {
      const run = yield* lntt(['guide'])
      assert.deepStrictEqual([run.code, run.out], [0, SKILLS.join('\n')])
    }),
  )

  it.effect('prints a skill’s guide after the folder its links start from', () =>
    Effect.gen(function* () {
      const run = yield* lntt(['guide', 'review'])
      assert.strictEqual(run.code, 0)
      assert.strictEqual(
        `${run.out}\n`,
        `<!-- lntt guide review: relative links start from ${PACKAGE}/skills/review -->\n\n${PACKAGE_FILES[`${PACKAGE}/skills/review/SKILL.md`]}`,
      )
    }),
  )

  it.effect(
    'fails on a skill the package does not have, naming the ones it has; a folder with no SKILL.md is none',
    () =>
      Effect.gen(function* () {
        const run = yield* lntt(['guide', 'nope'])
        assert.deepStrictEqual([run.code, run.out], [1, ''])
        assert.strictEqual(run.err, 'lntt guide: no skill nope; the skills are commit-message, decisions, review')
        assert.strictEqual((yield* lntt(['guide', 'drafts'])).code, 1)
      }),
  )

  it.effect('takes one skill at most: a usage error, exit 2', () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* lntt(['guide', 'review', 'decisions'])).code, 2)
    }),
  )
})
