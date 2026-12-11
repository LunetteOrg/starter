import { assert, describe, it } from '@effect/vitest'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as TestClock from 'effect/testing/TestClock'
import * as TestConsole from 'effect/testing/TestConsole'
import { ProjectConfigMemory } from '../../config/adapters/memory.ts'
import { WorkingDir } from '../../ports/working-dir.ts'
import {
  CiFilesMemory,
  CiLockFilesMemory,
  CiProcessesMemory,
  CircleCiMemory,
  CommandsMemory,
  LocalCommitMemory,
  MachineMemory,
  SignalsMemory,
} from '../adapters/memory.ts'
import type { CandidateConfig } from '../domain/candidate-config.ts'
import type { EventName } from '../domain/event.ts'
import type { LocalCommit } from '../ports/local-commit.ts'
import { CiFailed } from '../ports/local-commit.ts'
import { type LocalInput, local } from './local.ts'

const ROOT = '/repo'
const LOCKS = '/cache/lntt'

const CI = `
on:
  pull_request:
    branches: [main]
jobs:
  ci:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - run: echo lint
      - run: test -f must-exist
`

const RELEASE = `
on: [pull_request]
jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - run: npm publish
`

// A step that reads a secret the run does not have: not run, which --strict fails on.
const SECRET = `
on: [pull_request]
jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - run: npm publish
        env:
          NPM_TOKEN: \${{ secrets.NPM_TOKEN }}
`

const input = (fields: Partial<LocalInput> = {}): LocalInput => ({
  event: 'pull_request',
  list: false,
  strict: false,
  lock: true,
  ...fields,
})

// The world of one run: the repository's files, its configuration, its commit. A command `hang`
// never exits, `test -f must-exist` fails unless `exists`, any other exits 0.
function world(
  options: {
    files?: Record<string, string>
    config?: Record<string, unknown>
    commit?: Partial<LocalCommit['Service']>
    exists?: boolean
  } = {},
) {
  const locks = CiLockFilesMemory()
  // What each command saw when it started: its argv, and the lock files present.
  const ran: { argv: string[]; locks: string[] }[] = []
  const commands = CommandsMemory((argv) => {
    ran.push({ argv, locks: [...locks.files.keys()] })
    const last = argv.at(-1)
    if (last === 'hang') return { hang: true }
    return { code: last === 'test -f must-exist' && !options.exists ? 1 : 0 }
  })
  const files = Object.fromEntries(
    Object.entries(options.files ?? { '.github/workflows/ci.yml': CI }).map(([path, text]) => [
      `${ROOT}/${path}`,
      text,
    ]),
  )
  const layer = Layer.mergeAll(
    LocalCommitMemory(options.commit),
    CiFilesMemory(files),
    CircleCiMemory(() => ({ config: {} })),
    commands.layer,
    MachineMemory(),
    locks.layer,
    CiProcessesMemory({ self: 1000, running: new Set() }),
    SignalsMemory,
    ProjectConfigMemory({ data: options.config ?? {} }).layer,
    TestConsole.layer,
  )
  return { locks, ran, layer }
}

const output = Effect.gen(function* () {
  return {
    out: (yield* TestConsole.logLines).join('\n'),
    err: (yield* TestConsole.errorLines).join('\n'),
  }
})

describe('lntt ci local', () => {
  it.effect('refuses a dirty working tree, and runs nothing', () => {
    const w = world({ commit: { uncommitted: Effect.succeed(' M dirty') } })
    return Effect.gen(function* () {
      const error = yield* Effect.flip(local(input()))
      assert.instanceOf(error, CiFailed)
      assert.match(error.message, /^the working tree has uncommitted changes; .*\n M dirty$/)
      assert.deepStrictEqual(w.ran, [])
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('a workflow that does not parse is a failure naming it, and runs nothing', () => {
    const w = world({ files: { '.github/workflows/ci.yml': 'on: pull_request\njobs:\n  a:\n    steps: 3\n' } })
    return Effect.gen(function* () {
      assert.match((yield* Effect.flip(local(input()))).message, /^\.github\/workflows\/ci\.yml: /)
      assert.deepStrictEqual(w.ran, [])
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('--strict fails a run where something the cloud would run was not run', () => {
    const files = {
      '.github/workflows/ci.yml': CI,
      '.github/workflows/release.yml': SECRET,
    }
    const w = world({ files, exists: true })
    return Effect.gen(function* () {
      assert.strictEqual(yield* local(input()), 0)
      const lenient = (yield* output).out
      assert.match(lenient, /Not run \(⚠\) does not fail the run; --strict makes it fail\./)
      assert.strictEqual(yield* local(input({ strict: true })), 1)
      // The report knows the run is strict: it no longer says what --strict would do.
      assert.notMatch((yield* output).out.slice(lenient.length), /--strict makes it fail/)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('--job runs the job named; the summary names the others as not selected', () => {
    const w = world({
      files: { '.github/workflows/ci.yml': CI, '.github/workflows/release.yml': RELEASE },
      exists: true,
    })
    return Effect.gen(function* () {
      assert.strictEqual(yield* local(input({ only: ['ci.yml/ci'] })), 0)
      assert.match((yield* output).out, /1 passed, 0 failed, 0 cloud only, 0 skipped, 1 not selected with --job/)
      assert.notInclude(
        w.ran.map((r) => r.argv.at(-1)),
        'npm publish',
      )
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('an unknown --job is an UnknownJob that lists the jobs there are', () => {
    const w = world()
    return Effect.gen(function* () {
      const error = yield* Effect.flip(local(input({ only: ['nope'] })))
      assert.deepStrictEqual([error._tag, error.message], ['UnknownJob', 'no job nope (ci.yml/ci)'])
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('the run holds the lock while its steps run, and gives it back; --no-lock runs without it', () => {
    const w = world({ exists: true })
    return Effect.gen(function* () {
      assert.strictEqual(yield* local(input()), 0)
      assert.deepStrictEqual(w.ran.at(-1)?.locks, [`${LOCKS}/ci-local.lock`])
      assert.strictEqual(w.locks.text(`${LOCKS}/ci-local.lock`), undefined)
      assert.strictEqual(yield* local(input({ lock: false })), 0)
      assert.deepStrictEqual(w.ran.at(-1)?.locks, [])
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('--list prints the plan, runs nothing and takes no lock, even on a dirty tree', () => {
    const w = world({ commit: { uncommitted: Effect.succeed(' M dirty') } })
    return Effect.gen(function* () {
      yield* w.locks.put(`${LOCKS}/ci-local.lock`, '{"held":"by another run"}')
      assert.strictEqual(yield* local(input({ list: true })), 0)
      const { out } = yield* output
      assert.match(out, /pull request feat\/x → main/)
      assert.match(out, /uses: actions\/checkout@v7\n\s+→ no-op: the working tree is the checkout/)
      assert.deepStrictEqual(w.ran, [])
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('ci.local.lock: project takes a lock file per repository, named after its common dir', () => {
    const w = world({ exists: true, config: { ci: { local: { lock: 'project' } } } })
    return Effect.gen(function* () {
      assert.strictEqual(yield* local(input()), 0)
      const [lock] = w.ran.at(-1)?.locks ?? []
      assert.match(lock ?? '', /^\/cache\/lntt\/ci-local-repo-[0-9a-f]{12}\.lock$/)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('a lock that cannot be taken is a CiLockError naming --no-lock, and runs nothing', () => {
    const w = world({
      config: { ci: { local: { lock: 'project' } } },
      commit: { repository: Effect.fail(new CiFailed({ message: 'git rev-parse failed: not a git repository' })) },
    })
    return Effect.gen(function* () {
      const error = yield* Effect.flip(local(input()))
      assert.strictEqual(error._tag, 'CiLockError')
      assert.match(
        error.message,
        /^cannot take the ci:local lock \(git rev-parse failed: not a git repository\) — \/cache\/lntt; --no-lock runs without it$/,
      )
      assert.deepStrictEqual(w.ran, [])
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('without ci.local: a machine lock, and a step stopped after 30 minutes, naming the load', () => {
    const w = world({ files: { '.github/workflows/ci.yml': CI.replace('echo lint', 'hang') }, exists: true })
    return Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(local(input()))
      yield* TestClock.adjust(Duration.minutes(30))
      assert.strictEqual(yield* Fiber.join(fiber), 1)
      assert.deepStrictEqual(w.ran[0]?.locks, [`${LOCKS}/ci-local.lock`])
      const { out } = yield* output
      assert.match(out, /✖ ci\.yml\/ci .* failed: run: hang timed out/)
      assert.match(out, /\(timed out after 30m — load 1\.0 \/ 1\.0 \/ 1\.0 on 4 cores\)/)
      assert.match(out, /A timeout is not a verdict on the code/)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('a timeout from the configuration stops the step', () => {
    const w = world({
      files: { '.github/workflows/ci.yml': CI.replace('echo lint', 'hang') },
      config: { ci: { local: { timeoutMinutes: 0.005 } } },
    })
    return Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(local(input()))
      yield* TestClock.adjust(Duration.millis(300))
      assert.strictEqual(yield* Fiber.join(fiber), 1)
      assert.match((yield* output).out, /\(timed out after 0\.3s — load /)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('--list says which steps the event skips, by the base', () => {
    const files = {
      '.github/workflows/ci.yml': `
on: pull_request
jobs:
  ci:
    runs-on: ubuntu-latest
    steps:
      - if: github.base_ref == 'main'
        run: pnpm test
`,
    }
    const w = world({ files })
    return Effect.gen(function* () {
      yield* local(input({ list: true }))
      assert.match((yield* output).out, /pnpm test .*\n\s+→ runs on the host/)
      yield* local(input({ list: true, base: 'candidate/1' }))
      assert.match((yield* output).out, /pnpm test .*\n\s+→ skipped: the condition is false for this event/)
    }).pipe(Effect.provide(w.layer))
  })
})

describe('the base', () => {
  const CANDIDATE = { delivery: { candidate: { prefix: 'candidate/' } } }
  // The bases the commit was asked for, each answered candidate/13 from its fork point.
  const asked: [EventName, CandidateConfig | null][] = []
  const onCandidate = (warning: string | null = null): Partial<LocalCommit['Service']> => ({
    base: (event, candidate) =>
      Effect.sync(() => {
        asked.push([event, candidate])
        return { branch: 'candidate/13', ref: 'f0f0f0', warning }
      }),
  })

  it.effect('the one the commit resolves, for the event and the project’s candidate', () => {
    const w = world({ config: CANDIDATE, commit: onCandidate() })
    asked.length = 0
    return Effect.gen(function* () {
      yield* local(input({ list: true }))
      const { out, err } = yield* output
      assert.match(out, /pull request feat\/x → candidate\/13 @ c0ffee12 \(diff against f0f0f0, 1 files changed\)/)
      assert.strictEqual(err, '')
      assert.deepStrictEqual(
        asked.map(([event, candidate]) => [event, candidate?.prefix]),
        [['pull_request', 'candidate/']],
      )
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('a base that may be wrong is said on stderr', () => {
    const w = world({ commit: onCandidate('the open candidate is unknown') })
    return Effect.gen(function* () {
      yield* local(input({ list: true }))
      assert.strictEqual((yield* output).err, 'lntt ci: the open candidate is unknown')
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('an explicit --base wins, and none is resolved', () => {
    const w = world({ config: CANDIDATE, commit: onCandidate() })
    asked.length = 0
    return Effect.gen(function* () {
      yield* local(input({ list: true, base: 'main' }))
      assert.match((yield* output).out, /pull request feat\/x → main /)
      assert.deepStrictEqual(asked, [])
    }).pipe(Effect.provide(w.layer))
  })
})

describe('what the run gives its ports', () => {
  it.effect('the root as the folder they work in, and the candidate’s prefix for the event', () => {
    const seen: unknown[] = []
    const w = world({
      config: { delivery: { candidate: { prefix: 'rc/' } } },
      commit: {
        root: Effect.succeed(ROOT),
        event: (name, base, options) =>
          Effect.gen(function* () {
            seen.push([yield* WorkingDir, options])
            return {
              name,
              base,
              head: 'feat/x',
              sha: 'c0ffee1234',
              baseRef: null,
              changed: null,
              repository: null,
              defaultBranch: 'main',
            }
          }),
      },
    })
    return Effect.gen(function* () {
      yield* local(input({ list: true, base: 'main' }))
      assert.deepStrictEqual(seen, [[ROOT, { candidatePrefix: 'rc/' }]])
    }).pipe(Effect.provide(w.layer))
  })
})
