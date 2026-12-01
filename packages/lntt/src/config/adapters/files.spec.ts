import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { Git, type GitOperations } from '../../platform/git.ts'
import { WorkingDir } from '../../ports/working-dir.ts'
import { memoryFileSystem } from '../../testing/file-system.ts'
import { getValue } from '../domain/project.ts'
import { OperatorProfile } from '../ports/operator-profile.ts'
import { ProjectConfig } from '../ports/project-config.ts'
import { ProjectConfigFiles } from './files.ts'
import { OperatorProfileFiles } from './operator-files.ts'

// The adapters on a file system in memory: ProjectConfigFiles found from the WorkingDir,
// OperatorProfileFiles under HOME, git answering from a record.

const ROOT = '/project'
const HOME = '/home/me'

// The port's operations from `cwd`, as a command running there asks them.
const locate = (cwd: string) =>
  Effect.flatMap(ProjectConfig, (config) => config.locate).pipe(Effect.provideService(WorkingDir, cwd))
const readFile = (cwd: string) =>
  Effect.flatMap(ProjectConfig, (config) => config.file).pipe(Effect.provideService(WorkingDir, cwd))
const setConfig = (cwd: string, key: string, value: unknown) =>
  Effect.flatMap(ProjectConfig, (config) => config.set(key, value)).pipe(Effect.provideService(WorkingDir, cwd))
const readOperator = (home: string) => {
  assert.strictEqual(home, HOME, 'the adapter is built with HOME')
  return Effect.flatMap(OperatorProfile, (profile) => profile.read)
}

const JSONC = `{
  // The decision logs of this repo.
  "recording": {
    "language": "en", // records are written in English
    "logs": {
      "adr": { "path": "docs/adr" }
    }
  }
}
`

const YAML = `# The decision logs of this repo.
recording:
  language: en # records are written in English
  logs:
    adr:
      path: docs/adr
`

// A file system in memory with `files` in it, git answering `git`, and Path.
function setup(files: Record<string, string> = {}, git: Partial<GitOperations> = {}) {
  const fs = memoryFileSystem({ dirs: [ROOT] })
  const services = Layer.mergeAll(fs.layer, Path.layer, Git.memory(git))
  const layer = Layer.mergeAll(ProjectConfigFiles, OperatorProfileFiles(HOME)).pipe(Layer.provideMerge(services))
  const put = (path: string, text: string) => fs.put(path, text)
  return {
    fs,
    put,
    layer,
    ready: Effect.forEach(Object.entries(files), ([path, text]) => put(path, text), { discard: true }),
  }
}

// What an Effect failed with, as its message.
const failure = <A, E>(exit: Exit.Exit<A, E>) => {
  assert.ok(Exit.isFailure(exit), 'it fails')
  return String(Exit.isFailure(exit) ? exit.cause : '')
}

describe('finding the file', () => {
  it.effect('walks up from a subdirectory to .agents/config.jsonc', () => {
    const { layer, ready } = setup({ [`${ROOT}/.agents/config.jsonc`]: JSONC })
    return Effect.gen(function* () {
      yield* ready
      assert.deepStrictEqual(yield* locate(`${ROOT}/packages/deep/src`), {
        path: `${ROOT}/.agents/config.jsonc`,
        format: 'jsonc',
      })
    }).pipe(Effect.provide(layer))
  })

  it.effect('finds .agents/config.yml', () => {
    const { layer, ready } = setup({ [`${ROOT}/.agents/config.yml`]: YAML })
    return Effect.gen(function* () {
      yield* ready
      assert.deepStrictEqual(yield* locate(ROOT), { path: `${ROOT}/.agents/config.yml`, format: 'yaml' })
    }).pipe(Effect.provide(layer))
  })

  it.effect('refuses a directory that has both formats, naming them', () => {
    const { layer, ready } = setup({ [`${ROOT}/.agents/config.jsonc`]: JSONC, [`${ROOT}/.agents/config.yml`]: YAML })
    return Effect.gen(function* () {
      yield* ready
      const exit = yield* Effect.exit(locate(ROOT))
      assert.match(failure(exit), /ConfigInvalid/)
      assert.match(failure(exit), /config\.jsonc and .*config\.yml exist; keep one/)
    }).pipe(Effect.provide(layer))
  })

  it.effect('says so when there is none: a NoConfig, the one failure a command may answer with defaults', () => {
    const { layer } = setup()
    return Effect.gen(function* () {
      const exit = yield* Effect.exit(locate(ROOT))
      assert.match(failure(exit), /NoConfig/)
      assert.match(failure(exit), /no \.agents\/config\.jsonc or \.agents\/config\.yml in \/project or above/)
    }).pipe(Effect.provide(layer))
  })
})

describe('the WorkingDir', () => {
  it.effect('is read on each call, not where the layer was built', () => {
    const fs = memoryFileSystem({ dirs: ['/a', '/b'] })
    const layer = ProjectConfigFiles.pipe(Layer.provide(Layer.mergeAll(fs.layer, Path.layer)))
    return Effect.gen(function* () {
      yield* fs.put('/a/.agents/config.jsonc', JSONC)
      yield* fs.put('/b/.agents/config.yml', YAML)
      const config = yield* ProjectConfig
      assert.strictEqual((yield* config.locate).path, '/a/.agents/config.jsonc', 'the WorkingDir around the call')
      const elsewhere = yield* config.locate.pipe(Effect.provideService(WorkingDir, '/b'))
      assert.strictEqual(elsewhere.path, '/b/.agents/config.yml', 'another WorkingDir for one call')
    }).pipe(Effect.provide(layer), Effect.provideService(WorkingDir, '/a'))
  })
})

describe("the operator's WorkingDir", () => {
  it.effect("the project's profile is the one of the repository each call is in", () => {
    const fs = memoryFileSystem({ dirs: ['/a/.agents/local', '/b/.agents/local', HOME] })
    // git answers the common directory of the WorkingDir it is asked in.
    const git = Git.memory({
      commonDir: Effect.gen(function* () {
        return `${yield* WorkingDir}/.git`
      }),
      originUrl: Effect.succeed(''),
    })
    const layer = OperatorProfileFiles(HOME).pipe(Layer.provide(Layer.mergeAll(fs.layer, Path.layer, git)))
    return Effect.gen(function* () {
      yield* fs.put('/a/.agents/local/operator.yml', 'handle: a\n')
      yield* fs.put('/b/.agents/local/operator.yml', 'handle: b\n')
      const operator = yield* OperatorProfile
      assert.strictEqual((yield* operator.read).profile.handle, 'a', 'the WorkingDir around the call')
      const elsewhere = yield* operator.read.pipe(Effect.provideService(WorkingDir, '/b'))
      assert.strictEqual(elsewhere.profile.handle, 'b', 'another WorkingDir for one call')
    }).pipe(Effect.provide(layer), Effect.provideService(WorkingDir, '/a'))
  })
})

describe('a directory that cannot be searched', () => {
  it.effect('holds no file: the walk goes on up', () => {
    const fs = memoryFileSystem({ dirs: [ROOT], unreadable: [`${ROOT}/locked`] })
    return Effect.gen(function* () {
      yield* fs.put(`${ROOT}/.agents/config.jsonc`, JSONC)
      assert.strictEqual((yield* locate(`${ROOT}/locked/deep`)).path, `${ROOT}/.agents/config.jsonc`)
    }).pipe(Effect.provide(ProjectConfigFiles.pipe(Layer.provide(Layer.mergeAll(fs.layer, Path.layer)))))
  })
})

describe('reading and validating', () => {
  it.effect('JSONC and YAML give the same data, comments ignored', () => {
    const { fs, layer, put } = setup()
    return Effect.gen(function* () {
      yield* put(`${ROOT}/.agents/config.jsonc`, JSONC)
      const fromJsonc = (yield* readFile(ROOT)).data
      fs.files.delete(`${ROOT}/.agents/config.jsonc`)
      yield* put(`${ROOT}/.agents/config.yml`, YAML)
      assert.deepStrictEqual((yield* readFile(ROOT)).data, fromJsonc)
      assert.strictEqual(getValue(fromJsonc, 'recording.logs.adr.path'), 'docs/adr')
    }).pipe(Effect.provide(layer))
  })

  it.effect('accepts the $schema key editors use', () => {
    const { layer, put } = setup()
    return Effect.gen(function* () {
      yield* put(`${ROOT}/.agents/config.jsonc`, `{ "$schema": "../schema.json", "recording": { "logs": {} } }`)
      assert.deepStrictEqual((yield* readFile(ROOT)).data.recording, { logs: {} })
    }).pipe(Effect.provide(layer))
  })

  for (const [title, file, text, names] of [
    ['rejects an unknown section, naming it', 'config.jsonc', `{ "recordin": { "logs": {} } }`, /recordin/],
    [
      'rejects a value of the wrong type, naming where',
      'config.yml',
      'recording:\n  logs:\n    adr:\n      path: 42\n',
      /\/recording\/logs\/adr\/path/,
    ],
    [
      'reports a JSONC syntax error instead of reading half a file',
      'config.jsonc',
      '{ "recording": { "logs": { } ',
      /config\.jsonc: /,
    ],
  ] as const) {
    it.effect(`${title}: a ConfigInvalid`, () => {
      const { layer, put } = setup()
      return Effect.gen(function* () {
        yield* put(`${ROOT}/.agents/${file}`, text)
        const message = failure(yield* Effect.exit(readFile(ROOT)))
        assert.match(message, /ConfigInvalid/)
        assert.match(message, names)
      }).pipe(Effect.provide(layer))
    })
  }
})

describe('writing keeps the comments', () => {
  for (const [format, file, text, comments] of [
    ['JSONC', 'config.jsonc', JSONC, [/\/\/ The decision logs of this repo\./, /\/\/ records are written in English/]],
    ['YAML', 'config.yml', YAML, [/# The decision logs of this repo\./, /# records are written in English/]],
  ] as const) {
    it.effect(format, () => {
      const { fs, layer, put } = setup()
      const path = `${ROOT}/.agents/${file}`
      return Effect.gen(function* () {
        yield* put(path, text)
        yield* setConfig(ROOT, 'recording.logs.process', { path: 'docs/process' })
        for (const comment of comments) assert.match(fs.text(path) ?? '', comment)
        assert.strictEqual(getValue((yield* readFile(ROOT)).data, 'recording.logs.process.path'), 'docs/process')
      }).pipe(Effect.provide(layer))
    })
  }

  it.effect('refuses to write a value the schema rejects, leaving the file as it was', () => {
    const { fs, layer, put } = setup()
    const path = `${ROOT}/.agents/config.jsonc`
    return Effect.gen(function* () {
      yield* put(path, JSONC)
      assert.match(failure(yield* Effect.exit(setConfig(ROOT, 'recording.language', 7))), /ConfigInvalid/)
      assert.strictEqual(fs.text(path), JSONC)
    }).pipe(Effect.provide(layer))
  })
})

describe("the project's configuration as a port", () => {
  it.effect(
    'is the defaults with no file, read once per command and directory; a file that does not validate fails',
    () => {
      const { fs, put } = setup()
      // One command: the adapter built once, as a command's live layer is.
      const command = () =>
        Effect.map(ProjectConfig, (config) => ({
          data: (dir: string) => config.data.pipe(Effect.provideService(WorkingDir, dir)),
        })).pipe(Effect.provide(ProjectConfigFiles.pipe(Layer.provide(Layer.mergeAll(fs.layer, Path.layer)))))
      return Effect.gen(function* () {
        const first = yield* command()
        assert.deepStrictEqual(yield* first.data(`${ROOT}/sub`), {})
        yield* put(`${ROOT}/.agents/config.jsonc`, JSONC)
        assert.deepStrictEqual(yield* first.data(`${ROOT}/sub`), {}, 'read once per command')
        assert.strictEqual(
          getValue(yield* first.data(ROOT), 'recording.language'),
          'en',
          'another directory is read on its own',
        )
        const next = yield* command()
        assert.strictEqual(getValue(yield* next.data(`${ROOT}/sub`), 'recording.language'), 'en', 'found from below')
        yield* put(`${ROOT}/.agents/config.jsonc`, '{ "recordin": {} }')
        assert.match(failure(yield* Effect.exit((yield* command()).data(ROOT))), /ConfigInvalid/)
      })
    },
  )
})

// The operator profile, from a linked worktree of a clone whose main checkout is /main.
const MAIN = '/main'
const inClone = {
  commonDir: Effect.succeed(`${MAIN}/.git`),
  originUrl: Effect.succeed('git@github.com:LunetteOrg/demo.git'),
}

describe('finding the operator profile', () => {
  it.effect("from a linked worktree, reads the main checkout's .agents/local/", () => {
    const path = `${MAIN}/.agents/local/operator.jsonc`
    const { layer, ready } = setup({ [path]: '{ "handle": "ada" // me\n}' }, inClone)
    return Effect.gen(function* () {
      yield* ready
      const { profile, sources } = yield* readOperator(HOME)
      assert.strictEqual(profile.handle, 'ada')
      assert.deepStrictEqual(sources, [path])
    }).pipe(Effect.provide(layer))
  })

  it.effect('the project profile wins over the global one, key by key', () => {
    const global = `${HOME}/.agents/operator.yml`
    const project = `${MAIN}/.agents/local/operator.jsonc`
    const { layer, ready } = setup(
      {
        [global]: 'language: en\nrole: developer\naccounts:\n  github: ada\n',
        [project]: '{ "role": "product", "accounts": { "google": "ada@example.org" } }',
      },
      inClone,
    )
    return Effect.gen(function* () {
      yield* ready
      const { profile, sources } = yield* readOperator(HOME)
      assert.deepStrictEqual(profile, {
        language: 'en',
        role: 'product',
        accounts: { github: 'ada', google: 'ada@example.org' },
      })
      assert.deepStrictEqual(sources, [global, project])
    }).pipe(Effect.provide(layer))
  })

  it.effect('without a main-checkout file, falls back to ~/.agents/projects/<org>/<repo>/', () => {
    const path = `${HOME}/.agents/projects/LunetteOrg/demo/operator.yml`
    const { layer, ready } = setup({ [path]: 'handle: ada\n' }, inClone)
    return Effect.gen(function* () {
      yield* ready
      const { profile, sources } = yield* readOperator(HOME)
      assert.strictEqual(profile.handle, 'ada')
      assert.deepStrictEqual(sources, [path])
    }).pipe(Effect.provide(layer))
  })

  it.effect('with no profile at all, the speaker is a developer', () => {
    const { layer } = setup({}, inClone)
    return Effect.gen(function* () {
      assert.deepStrictEqual(yield* readOperator(HOME), { profile: { role: 'developer' }, sources: [] })
    }).pipe(Effect.provide(layer))
  })

  it.effect('outside a git repository, only the global profile counts', () => {
    // Git.memory fails every operation it is not given, as git does outside a repository.
    const { layer, ready } = setup({ [`${HOME}/.agents/operator.yml`]: 'handle: ada\n' })
    return Effect.gen(function* () {
      yield* ready
      assert.strictEqual((yield* readOperator(HOME)).profile.handle, 'ada')
    }).pipe(Effect.provide(layer))
  })

  it.effect('refuses both formats in one place, and a profile the schema rejects', () => {
    const { fs, layer, put } = setup({}, inClone)
    return Effect.gen(function* () {
      yield* put(`${MAIN}/.agents/local/operator.jsonc`, '{}')
      yield* put(`${MAIN}/.agents/local/operator.yml`, '{}')
      assert.match(failure(yield* Effect.exit(readOperator(HOME))), /keep one/)
      fs.files.delete(`${MAIN}/.agents/local/operator.yml`)
      yield* put(`${MAIN}/.agents/local/operator.jsonc`, '{ "confidence": { "git": { "level": 9 } } }')
      const message = failure(yield* Effect.exit(readOperator(HOME)))
      assert.match(message, /ConfigInvalid/)
      assert.match(message, /operator\.jsonc/)
      assert.match(message, /\/confidence\/git\/level/)
    }).pipe(Effect.provide(layer))
  })
})

describe('review.stateDir', () => {
  it.effect('is a path in the profile, and a project profile wins over the global one', () => {
    const { layer, ready } = setup(
      {
        [`${HOME}/.agents/operator.jsonc`]: '{ "review": { "stateDir": "~/a" } }',
        [`${MAIN}/.agents/local/operator.jsonc`]: '{ "review": { "stateDir": "~/b" } }',
      },
      inClone,
    )
    return Effect.gen(function* () {
      yield* ready
      assert.deepStrictEqual((yield* readOperator(HOME)).profile.review, { stateDir: '~/b' })
    }).pipe(Effect.provide(layer))
  })

  it.effect('refuses a value that is not a path, and a key the section does not have', () => {
    const { layer, put } = setup({}, inClone)
    return Effect.gen(function* () {
      for (const bad of [
        '{ "review": { "stateDir": 3 } }',
        '{ "review": { "stateDir": "" } }',
        '{ "review": { "dir": "x" } }',
      ]) {
        yield* put(`${MAIN}/.agents/local/operator.jsonc`, bad)
        assert.match(failure(yield* Effect.exit(readOperator(HOME))), /ConfigInvalid/, bad)
      }
    }).pipe(Effect.provide(layer))
  })
})
