import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import { ChildProcessSpawner } from 'effect/process'
import { WorkingDir } from '../../ports/working-dir.ts'
import { memoryFileSystem } from '../../testing/file-system.ts'
import { memorySpawner, type Said } from '../../testing/spawner.ts'
import { CircleCi } from '../ports/circleci.ts'
import { CiFailed } from '../ports/local-commit.ts'
import { CircleCiCli } from './circleci-cli.ts'

// The port over a circleci CLI that answers `said`, its temporary folder /tmp/ci; `source` is the
// configuration the CLI found in the file it was given.
function circleci(said: Said) {
  const fs = memoryFileSystem({ dirs: ['/tmp'] })
  const sources: (string | undefined)[] = []
  const spawner = memorySpawner((_command, args) => {
    sources.push(fs.text(args.at(-1) as string))
    return said
  })
  const folders: (string | undefined)[] = []
  // The same spawner, each command's folder kept.
  const inFolders = Layer.effect(ChildProcessSpawner.ChildProcessSpawner)(
    Effect.map(ChildProcessSpawner.ChildProcessSpawner, (service) =>
      ChildProcessSpawner.make((command) => {
        if (command._tag === 'StandardCommand') folders.push(command.options.cwd)
        return service.spawn(command)
      }),
    ),
  ).pipe(Layer.provide(spawner.layer))
  const files = Layer.effect(FileSystem.FileSystem)(
    Effect.map(FileSystem.FileSystem, (service) =>
      FileSystem.FileSystem.of({
        ...service,
        makeTempDirectoryScoped: () =>
          Effect.acquireRelease(Effect.as(service.makeDirectory('/tmp/ci'), '/tmp/ci'), (dir) =>
            Effect.ignore(service.remove(dir, { recursive: true })),
          ),
      }),
    ),
  ).pipe(Layer.provide(fs.layer))
  const layer = CircleCiCli.pipe(Layer.provide(Layer.merge(files, inFolders)))
  const process = (path: string, text: string, parameters: Record<string, unknown>) =>
    Effect.flatMap(CircleCi, (port) => port.process(path, text, parameters)).pipe(Effect.provide(layer))
  return { fs, asked: spawner.asked, sources, folders, process }
}

describe('CircleCiCli', () => {
  it.effect('processes a configuration written in a temporary folder, gone with the call', () => {
    const cli = circleci({ out: 'version: 2.1\njobs: {}\n' })
    return Effect.gen(function* () {
      const result = yield* cli
        .process('.circleci/config.yml', 'version: 2.1', { 'run-ci': true })
        .pipe(Effect.provideService(WorkingDir, '/repo'))
      assert.deepStrictEqual(result, { config: { version: 2.1, jobs: {} } })
      assert.deepStrictEqual(cli.sources, ['version: 2.1'])
      // From the repository's root, wherever lntt was started.
      assert.deepStrictEqual(cli.folders, ['/repo'])
      assert.deepStrictEqual(
        [cli.asked[0]?.command, ...(cli.asked[0]?.args ?? [])],
        [
          'circleci',
          '--skip-update-check',
          'config',
          'process',
          '--pipeline-parameters',
          '{"run-ci":true}',
          '/tmp/ci/source.yml',
        ],
      )
      assert.deepStrictEqual([...cli.fs.files.keys()], [])
    })
  })

  for (const [what, said, message] of [
    [
      'a rejected token is named, not reported as a generic failure',
      { err: 'Error: The API token was rejected by CircleCI', code: 255 },
      /^the stored CircleCI login is not valid/,
    ],
    [
      'any other failure stays a generic one, with the CLI output',
      { err: 'Error: unknown orb', code: 1 },
      /^circleci config process \.circleci\/config\.yml: Error: unknown orb$/,
    ],
    [
      'a CLI that says why on stdout is named by it',
      { out: 'Error: config is invalid', code: 1 },
      /^circleci config process \.circleci\/config\.yml: Error: config is invalid$/,
    ],
    ['a missing CLI is reported as not installed', 'missing', /not installed \(brew install circleci\)/],
  ] as const) {
    it.effect(`a configuration the CLI refuses is a CiFailed: ${what}`, () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(circleci(said).process('.circleci/config.yml', 'x', {}))
        assert.instanceOf(error, CiFailed)
        assert.match(error.message, message)
      }),
    )
  }
})
