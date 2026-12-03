import { assert, describe, it } from '@effect/vitest'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as TestConsole from 'effect/testing/TestConsole'
import { ProjectConfigMemory } from '../../config/adapters/memory.ts'
import { StdinMemory } from '../../platform/stdin.ts'
import { CliTest } from '../../testing/cli.ts'
import { BranchIssuesMemory, CheckoutMemory, LinkedIssueMemory } from '../adapters/memory.ts'
import { BranchLayer, branch } from './branch.ts'

// lntt branch's Command over Command.runWith: which use case its arguments run, on the memory
// adapters given through BranchLayer; a usage error is a CliError, and a failure is labelled with
// the command. What the use cases do is in ../app/.

const ISSUE_77 = { title: 'Branch names follow type/issue/slug', labels: [], type: null }
const SHA = '1111111111111111111111111111111111111111'

const lntt = (args: string[], options: { branch?: string; stdin?: string } = {}) => {
  const checkout = { branch: options.branch ?? 'main', branches: [], candidates: {}, renamed: [] as string[] }
  const layer = Layer.mergeAll(
    CheckoutMemory(checkout),
    BranchIssuesMemory({ 77: ISSUE_77 }),
    LinkedIssueMemory(null),
    ProjectConfigMemory({ data: {} }).layer,
    StdinMemory(options.stdin ?? '', options.stdin === undefined ? 'stdin was read' : undefined),
  )
  return Effect.gen(function* () {
    const failure = yield* Effect.flip(Command.runWith(branch, { version: 'test' })(args)).pipe(Effect.option)
    return {
      error: failure._tag === 'Some' ? failure.value : null,
      out: (yield* TestConsole.logLines).join('\n'),
      err: (yield* TestConsole.errorLines).join('\n'),
      renamed: checkout.renamed,
    }
  }).pipe(
    Effect.provideService(BranchLayer, layer),
    Effect.provide(Layer.mergeAll(CliTest, Layer.fresh(TestConsole.layer))),
  )
}

const usageError = (error: unknown) => error !== null && CliError.isCliError(error)

describe('lntt branch', () => {
  it.effect('name --issue <n> prints the name; name --type --slug the one with no issue', () =>
    Effect.gen(function* () {
      const issue = yield* lntt(['name', '--issue', '77'])
      assert.deepStrictEqual([issue.error, issue.out], [null, 'feat/77/branch-names-follow-type'])
      const none = yield* lntt(['name', '--type', 'docs', '--slug', 'version-numbering'])
      assert.deepStrictEqual([none.error, none.out], [null, 'docs/no-issue/version-numbering'])
    }),
  )

  it.effect('name: an --issue that is not a number, or no issue without both --type and --slug, is a usage error', () =>
    Effect.gen(function* () {
      for (const args of [
        ['name', '--issue', 'abc'],
        ['name', '--issue', '0'],
        ['name', '--type', 'docs'],
        ['name', '--type', '', '--slug', 'x'],
        ['name', '--issue', ''],
        ['name'],
      ]) {
        assert.ok(usageError((yield* lntt(args)).error), args.join(' '))
      }
    }),
  )

  it.effect('name: an empty --type or --slug counts as not given', () =>
    Effect.gen(function* () {
      const r = yield* lntt(['name', '--issue', '77', '--type', '', '--slug', ''])
      assert.deepStrictEqual([r.error, r.out], [null, 'feat/77/branch-names-follow-type'])
    }),
  )

  it.effect('check: an empty --branch is the current one; --pre-push reads stdin even with --branch', () =>
    Effect.gen(function* () {
      const current = yield* lntt(['check', '--branch', ''], { branch: 'wip' })
      assert.match((current.error as { message: string }).message, /^lntt branch: wip does not follow/)
      const pushed = yield* lntt(['check', '--pre-push', '--branch', 'feat/1/ok'], {
        stdin: `refs/heads/x ${SHA} refs/heads/wip ${SHA}\n`,
      })
      assert.match((pushed.error as { message: string }).message, /^lntt branch: wip does not follow/)
    }),
  )

  it.effect('check: the branch named, or with --pre-push those on stdin; a failure labelled lntt branch', () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* lntt(['check', '--branch', 'feat/1/ok'])).error, null)
      const wrong = yield* lntt(['check', '--branch', 'wip'])
      assert.match((wrong.error as { message: string }).message, /^lntt branch: wip does not follow type\/issue\/slug/)
      const pushed = yield* lntt(['check', '--pre-push'], { stdin: `refs/heads/x ${SHA} refs/heads/wip ${SHA}\n` })
      assert.match((pushed.error as { message: string }).message, /^lntt branch: wip does not follow/)
      const fine = yield* lntt(['check', '--pre-push', '--branch', 'wip'], {
        stdin: `refs/heads/x ${SHA} refs/heads/feat/1/ok ${SHA}\n`,
      })
      assert.strictEqual(fine.error, null)
    }),
  )

  it.effect('rename renames the branch a tool named', () =>
    Effect.gen(function* () {
      const r = yield* lntt(['rename'], { branch: 'ilmeskio/chore-98-orca-yaml' })
      assert.deepStrictEqual([r.error, r.renamed], [null, ['chore/98/orca-yaml']])
    }),
  )

  it.effect('an unknown subcommand is a usage error', () =>
    Effect.gen(function* () {
      assert.ok(usageError((yield* lntt(['nope'])).error))
    }),
  )
})
