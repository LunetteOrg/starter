import { assert, describe, it } from '@effect/vitest'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as TestConsole from 'effect/testing/TestConsole'
import { BranchIssuesMemory } from '../../branch/adapters/memory.ts'
import { ProjectConfigMemory } from '../../config/adapters/memory.ts'
import { MailboxFilesAt } from '../../messages/adapters/files.ts'
import { CliTest } from '../../testing/cli.ts'
import { memoryFileSystem } from '../../testing/file-system.ts'
import { AGENT_FILES } from '../../testing/templates.ts'
import {
  ApprovalsMemory,
  BasesMemory,
  BriefsMemory,
  HostMemory,
  type HostState,
  hostState,
  WorkspaceMemory,
} from '../adapters/memory.ts'
import type { WorktreeHost } from '../domain/agent.ts'
import { StartLayer, worktree } from './worktree.ts'

// lntt worktree start's Command over Command.runWith, on the memory adapters given through
// StartLayer: the flags that reach the host's jobs, the usage errors found before anything starts,
// and a failure labelled with the command. What a start does with its jobs is ../app/start.spec.ts.

const ISSUES = { 89: { title: 'Board status', labels: [], type: null } }

// The command on `files`, by path.
function lnttIn(files: Record<string, string>, ...args: string[]) {
  const fs = memoryFileSystem({ dirs: ['/repo/.git'] })
  for (const [path, text] of Object.entries(files)) fs.files.set(path, { text, mtime: 0 })
  const hosts: { asked: (WorktreeHost | undefined)[]; host: HostState | null } = { asked: [], host: null }
  const layerOf = (kind: WorktreeHost | undefined) => {
    hosts.asked.push(kind)
    hosts.host = hostState(kind ?? 'orca')
    return Layer.mergeAll(
      HostMemory(hosts.host),
      WorkspaceMemory({ slot: 0 }),
      BriefsMemory(AGENT_FILES),
      BasesMemory({ new: 'origin/main', hotfix: 'origin/main', asked: [] }),
      ApprovalsMemory(new Map()),
      BranchIssuesMemory(ISSUES),
      ProjectConfigMemory({ data: {} }).layer,
      MailboxFilesAt('/repo/.git/lntt-messages'),
    ).pipe(Layer.provide(fs.layer))
  }
  return Effect.gen(function* () {
    const failed = yield* Effect.flip(Command.runWith(worktree, { version: 'test' })(['start', ...args])).pipe(
      Effect.option,
    )
    return {
      error: failed._tag === 'Some' ? failed.value : null,
      err: (yield* TestConsole.errorLines).join('\n'),
      opened: hosts.host?.opened ?? [],
      asked: hosts.asked,
    }
  }).pipe(
    Effect.provideService(StartLayer, layerOf),
    Effect.provide(Layer.mergeAll(Layer.provideMerge(fs.layer, CliTest), Layer.fresh(TestConsole.layer))),
  )
}

const lntt = (...args: string[]) => lnttIn({}, ...args)

describe('lntt worktree start', () => {
  it.effect('the flags reach the job: the host asked, the agent, the base, the parent, the prompt', () =>
    Effect.gen(function* () {
      const r = yield* lntt('--issue', '89', '--host', 'herdr', '--model', 'opus', '--base', 'feat/1/x')
      assert.strictEqual(r.error, null, r.err)
      assert.deepStrictEqual(r.asked, ['herdr'])
      const [job] = r.opened
      assert.deepStrictEqual(
        [job?.issue, job?.base, job?.agent],
        [89, 'origin/feat/1/x', { kind: 'claude', model: 'opus' }],
      )
      const tuned = yield* lntt(
        ...['--issue', '89', '--kind', 'codex', '--model', 'gpt-6', '--effort', 'high', '--prompt', 'extra'],
        ...['--theme', 't', '--parent', 'current'],
      )
      assert.strictEqual(tuned.error, null, tuned.err)
      const [child] = tuned.opened
      assert.deepStrictEqual(child?.agent, { kind: 'codex', model: 'gpt-6', effort: 'high' })
      assert.strictEqual(child?.parent, 'current')
      assert.ok(child?.brief.endsWith('\n\n## Added at start\n\nextra\n'), child?.brief)
      const session = yield* lntt('--issue', '89', '--no-agent')
      assert.deepStrictEqual(session.asked, [undefined], 'no --host: the session’s, read by live.ts')
      assert.strictEqual(session.opened[0]?.agent, null)
    }),
  )

  for (const [args, said] of [
    [['--issue', '0'], '--issue takes a number, not 0'],
    [['--issue', '89', '--host', 'wave'], '--host is orca, herdr, git, not wave'],
    [['--issue', '89', '--theme', 'Not_A_Slug'], '--theme is a slug (a-z, 0-9, -), not Not_A_Slug'],
    [['--issue', '89', '--coordinator'], '--coordinator needs the theme: --theme <slug>'],
    [['--issue', '89', '--coordinator', '--theme', 't', '--size', 'M'], '--size is a child’s: a coordinator has none'],
    [['--issue', '89', '--approve', '89'], '--approve is the coordinator’s: the children it may start at once'],
    [['--issue', '89', '--workflow'], '--workflow needs the theme the child belongs to: --theme <slug>'],
    [
      ['--issue', '89', '--coordinator', '--theme', 't', '--approve', '84'],
      '--approve 84 is not one of the --issue of the theme',
    ],
  ] as const) {
    it.effect(`a usage error, before anything starts: ${said}`, () =>
      Effect.gen(function* () {
        const r = yield* lntt(...args)
        assert.ok(r.error !== null && CliError.isCliError(r.error), String(r.error))
        assert.strictEqual(r.err, `lntt worktree: ${said}`)
        assert.deepStrictEqual(r.asked, [], 'no layer was built')
      }),
    )
  }

  it.effect('no --issue is a usage error of the parser, before anything starts', () =>
    Effect.gen(function* () {
      const r = yield* lntt('--host', 'git')
      assert.ok(r.error !== null && CliError.isCliError(r.error), String(r.error))
      assert.deepStrictEqual(r.asked, [])
    }),
  )

  it.effect('a context file that cannot be read is a failure; an empty one a usage error', () =>
    Effect.gen(function* () {
      const missing = yield* lntt('--issue', '89', '--theme', 't', '--context', '/nowhere.md')
      assert.ok(missing.error !== null && !CliError.isCliError(missing.error))
      assert.match((missing.error as { message: string }).message, /^lntt worktree: .*nowhere\.md/)
      const empty = yield* lnttIn({ '/context.md': ' \n' }, '--issue', '89', '--theme', 't', '--context', '/context.md')
      assert.ok(empty.error !== null && CliError.isCliError(empty.error))
      assert.strictEqual(empty.err, 'lntt worktree: --context /context.md is empty')
      const given = yield* lnttIn(
        { '/context.md': 'Neighbours.\n' },
        '--issue',
        '89',
        '--theme',
        't',
        '--context',
        '/context.md',
      )
      assert.strictEqual(given.error, null, given.err)
      assert.strictEqual(given.opened.length, 1)
    }),
  )

  it.effect('a failure of the start is labelled with the command', () =>
    Effect.gen(function* () {
      const r = yield* lntt('--issue', '404')
      assert.ok(r.error !== null && !CliError.isCliError(r.error))
      assert.match((r.error as { message: string }).message, /^lntt worktree: .*issues\/404 failed: HTTP 404$/)
    }),
  )
})
