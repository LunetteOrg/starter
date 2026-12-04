import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as TestClock from 'effect/testing/TestClock'
import * as TestConsole from 'effect/testing/TestConsole'
import { BranchIssuesMemory } from '../../branch/adapters/memory.ts'
import type { IssueData } from '../../branch/domain/convention.ts'
import { ProjectConfigMemory } from '../../config/adapters/memory.ts'
import { MailboxFilesAt } from '../../messages/adapters/files.ts'
import { type Mailbox, MailboxFailed } from '../../messages/ports/mailbox.ts'
import { memoryFileSystem } from '../../testing/file-system.ts'
import { answer, pending } from '../../testing/messages.ts'
import { AGENT_FILES } from '../../testing/templates.ts'
import {
  ApprovalsMemory,
  BasesMemory,
  type BasesState,
  BriefsMemory,
  HostMemory,
  hostState,
  WorkspaceMemory,
  type WorkspaceState,
} from '../adapters/memory.ts'
import type { WorktreeHost } from '../domain/agent.ts'
import type { Start, StartCommand } from '../domain/start.ts'
import { startWork } from './start.ts'

const BOX = '/repo/.git/lntt-messages'
const THEME = 'release-0-6-1'
const COORDINATOR_BRANCH = `chore/no-issue/${THEME}`
const ORCA = '/opt/orca/bin/orca'

const ISSUES: Record<number, IssueData> = {
  84: { title: 'Coordinator mode: a theme parent delegates', labels: [{ name: 'enhancement' }], type: null },
  89: { title: 'Board status for released issues', labels: [{ name: 'enhancement' }], type: null },
  90: { title: 'The board loses its status', labels: [{ name: 'hotfix' }], type: null },
}

const CONFIG = {
  coordinator: {
    gate: 'propose',
    models: {
      coordinator: { model: 'sonnet' },
      children: { S: { model: 'sonnet' }, M: { model: 'opus', effort: 'high' } },
    },
  },
}

// The use case on the memory adapters: an Orca host that records the jobs it is handed (or refuses
// them), the main checkout at /repo, GitHub's issues, the project's configuration, the shipped
// briefs, the bases, the approvals, and the mailbox in the git directory, on a file system in
// memory.
function world(config: Record<string, unknown> = CONFIG, kind: WorktreeHost = 'orca') {
  const fs = memoryFileSystem({ dirs: ['/repo/.git'] })
  const host = hostState(kind, { cli: ORCA })
  const workspace: WorkspaceState = { slot: 0, main: '/repo' }
  const bases: BasesState = { new: 'origin/main', hotfix: 'origin/main', asked: [] }
  const approvals = new Map<string, Set<number>>()
  const state = { mailbox: BOX as string | MailboxFailed }
  const layer = Layer.mergeAll(
    fs.layer,
    ProjectConfigMemory({ data: config }).layer,
    HostMemory(host),
    WorkspaceMemory(workspace),
    BriefsMemory(AGENT_FILES),
    BasesMemory(bases),
    ApprovalsMemory(approvals),
    BranchIssuesMemory(ISSUES),
  )
  // One start: what it printed, and the message it failed with (null when it did not).
  const lntt = (parsed: Partial<StartCommand>) =>
    Effect.gen(function* () {
      const command = { issues: [], given: {}, noAgent: false, coordinator: false, approve: [], workflow: false }
      const failure = yield* startWork({ ...command, pollMs: 50, ...parsed }).pipe(
        Effect.match({ onFailure: (error) => error.message, onSuccess: () => null }),
      )
      return {
        failure,
        out: (yield* TestConsole.logLines).join('\n'),
        err: (yield* TestConsole.errorLines).join('\n'),
      }
    }).pipe(
      Effect.provide(Layer.fresh(TestConsole.layer)),
      Effect.provide(Layer.suspend(() => MailboxFilesAt(state.mailbox))),
    )
  const opened = (): Start[] => host.opened
  const markers = () =>
    [...fs.files.entries()]
      .filter(([path]) => path.startsWith(`${BOX}/started/`))
      .map(([, file]) => JSON.parse(file.text) as Record<string, unknown>)
  const putMarker = (marker: Record<string, unknown>) =>
    fs.put(`${BOX}/started/${encodeURIComponent(marker.branch as string)}.json`, `${JSON.stringify(marker)}\n`)
  // The theme's coordinator worktree, started.
  const coordinated = () => putMarker({ branch: COORDINATOR_BRANCH, issue: null, to: 'orchestrator', theme: THEME })
  const approved = (...issues: number[]) => approvals.set(THEME, new Set(issues))
  const child = (more: Partial<StartCommand> = {}): Partial<StartCommand> => ({
    issues: [89],
    theme: THEME,
    parent: 'current',
    context: 'Your neighbours: #89 (no lntt code).\n',
    ...more,
  })
  return {
    fs,
    host,
    workspace,
    bases,
    approvals,
    state,
    layer,
    lntt,
    opened,
    markers,
    putMarker,
    coordinated,
    approved,
    child,
  }
}

const briefOf = (job: Start | undefined) => job?.brief as string

describe('lntt worktree start --coordinator', () => {
  it.effect('--prompt adds to the coordinator’s brief, in a section of its own at the end', () => {
    const w = world()
    return Effect.gen(function* () {
      const r = yield* w.lntt({ coordinator: true, theme: 't', issues: [84], prompt: 'extra' })
      assert.strictEqual(r.failure, null, r.err)
      const [job] = w.opened()
      assert.deepStrictEqual([job?.issue, job?.branch, job?.agent?.model], [null, 'chore/no-issue/t', 'sonnet'])
      const brief = briefOf(job)
      assert.match(brief, /You write no code/)
      assert.match(brief, /#84: Coordinator mode/)
      assert.match(brief, /\/opt\/orca\/bin\/orca worktree set/)
      assert.ok(brief.endsWith('\n\n## Added at start\n\nextra\n'), brief)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('a start that fails leaves no marker: the theme has no coordinator, and no gate waits', () => {
    const w = world()
    return Effect.gen(function* () {
      w.host.fails = 'orca worktree create: orca: the terminal did not start'
      const failed = yield* w.lntt({ coordinator: true, theme: THEME, issues: [84] })
      assert.strictEqual(failed.failure, 'orca worktree create: orca: the terminal did not start')
      assert.deepStrictEqual(w.markers(), [])
      delete w.host.fails
      const r = yield* w.lntt(w.child())
      assert.strictEqual(r.failure, null, r.err)
      assert.notInclude(r.err, 'no child is created')
      assert.match(briefOf(w.opened().at(-1)), /lntt ask --to orchestrator --issue 89/)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('a second start that fails leaves the live coordinator’s marker', () => {
    const w = world()
    return Effect.gen(function* () {
      // The live marker carries a field the start would not write: only a restore keeps it.
      const live = {
        branch: COORDINATOR_BRANCH,
        issue: null,
        to: 'orchestrator',
        theme: THEME,
        since: 'the first start',
      }
      yield* w.putMarker(live)
      w.host.fails = 'the terminal did not start'
      assert.notStrictEqual((yield* w.lntt({ coordinator: true, theme: THEME, issues: [84] })).failure, null)
      assert.deepStrictEqual(w.markers(), [live])
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('--approve keeps the children the coordinator may start without asking', () => {
    const w = world()
    return Effect.gen(function* () {
      const r = yield* w.lntt({ coordinator: true, theme: THEME, issues: [84, 89], approve: [89] })
      assert.strictEqual(r.failure, null, r.err)
      assert.deepStrictEqual([...(w.approvals.get(THEME) ?? [])], [89])
    }).pipe(Effect.provide(w.layer))
  })
})

describe('lntt worktree start --theme (a coordinator’s child)', () => {
  it.effect(
    'a theme with no coordinator worktree: the child reports to the orchestrator, the theme’s context and Size kept',
    () => {
      const w = world()
      return Effect.gen(function* () {
        const r = yield* w.lntt(w.child({ size: 'M' }))
        assert.strictEqual(r.failure, null, r.err)
        const [job] = w.opened()
        assert.deepStrictEqual(job?.agent, { kind: 'claude', model: 'opus', effort: 'high' })
        assert.strictEqual(job?.parent, 'current')
        const brief = briefOf(job)
        assert.match(brief, /## The theme\n\nYour neighbours: #89/)
        assert.match(brief, /lntt ask --to orchestrator --issue 89 "#89 ready: /)
        assert.notMatch(brief, /--to coordinator|your coordinator|the coordinator/i)
        const [marker] = w.markers()
        assert.deepStrictEqual(marker, {
          branch: marker?.branch,
          issue: 89,
          to: 'orchestrator',
          worktree: '/repo/.worktrees/feat-89-board-status-released-issues',
        })
        assert.match(r.err, /theme release-0-6-1 has no coordinator worktree/)
      }).pipe(Effect.provide(w.layer))
    },
  )

  it.effect(
    'the marker records the worktree as the workspaces name it; a host that names no folder leaves it out',
    () => {
      const w = world()
      return Effect.gen(function* () {
        // A host's folder reached through a symlink, as /tmp is /private/tmp on macOS.
        w.workspace.folders = {
          '/repo/.worktrees/feat-89-board-status-released-issues': '/private/repo/.worktrees/feat-89',
        }
        const linked = yield* w.lntt(w.child({ size: 'M' }))
        assert.strictEqual(linked.failure, null, linked.err)
        assert.strictEqual(w.markers()[0]?.worktree, '/private/repo/.worktrees/feat-89')
        w.host.noPath = true
        const r = yield* w.lntt(w.child({ size: 'M' }))
        assert.strictEqual(r.failure, null, r.err)
        const [marker] = w.markers()
        assert.deepStrictEqual(marker, { branch: marker?.branch, issue: 89, to: 'orchestrator' })
      }).pipe(Effect.provide(w.layer))
    },
  )

  it.effect('a marker of the theme that is not the coordinator’s (a child’s, on an issue) is no coordinator', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* w.putMarker({ branch: COORDINATOR_BRANCH, issue: 89, to: 'coordinator', theme: THEME })
      const r = yield* w.lntt(w.child())
      assert.strictEqual(r.failure, null, r.err)
      assert.match(briefOf(w.opened()[0]), /lntt ask --to orchestrator --issue 89/)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect(
    '--prompt adds to a child’s brief, with --context and --workflow; without --workflow there is no section',
    () => {
      const w = world()
      return Effect.gen(function* () {
        yield* w.coordinated()
        w.approved(89)
        yield* w.lntt(w.child({ workflow: true, prompt: 'Rebase on #84 first.' }))
        const brief = briefOf(w.opened()[0])
        assert.match(brief, /^You are working on issue #89/)
        assert.match(brief, /## The theme\n\nYour neighbours: #89/)
        assert.match(brief, /At most 6 agents/)
        assert.ok(brief.endsWith('\n\n## Added at start\n\nRebase on #84 first.\n'), brief)
        yield* w.lntt(w.child())
        assert.notMatch(briefOf(w.opened()[1]), /ultracode|workflow/i)
      }).pipe(Effect.provide(w.layer))
    },
  )

  it.effect('the command line wins over the Size; a Size that does not exist is refused before anything', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* w.coordinated()
      w.approved(89)
      yield* w.lntt(w.child({ size: 'M', given: { model: 'haiku' } }))
      assert.strictEqual(w.opened()[0]?.agent?.model, 'haiku')
      const size = yield* w.lntt(w.child({ size: 'XXL' }))
      assert.match(size.failure ?? '', /XS, S, M, L or XL/)
      assert.strictEqual(w.opened().length, 1)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('gate: free starts at once', () => {
    const w = world({ coordinator: { gate: 'free' } })
    return Effect.gen(function* () {
      yield* w.coordinated()
      const r = yield* w.lntt(w.child())
      assert.strictEqual(r.failure, null, r.err)
      assert.strictEqual(w.opened().length, 1)
    }).pipe(Effect.provide(w.layer))
  })

  // The mailbox the command writes to, on the world's file system.
  const inBox = <A, E>(effect: Effect.Effect<A, E, Mailbox>) => effect.pipe(Effect.provide(MailboxFilesAt(BOX)))

  // The proposal waits for the orchestrator's answer on the mailbox; the answer comes on the TestClock.
  const proposed = (w: ReturnType<typeof world>, reply: string) =>
    Effect.gen(function* () {
      yield* w.coordinated()
      const starting = yield* Effect.forkChild(w.lntt(w.child()))
      yield* TestClock.adjust('10 millis')
      const [message] = yield* inBox(pending('orchestrator'))
      assert.match(
        message?.question ?? '',
        /^Coordinator release-0-6-1 proposes to start:\n- #89: Board status for released issues \(on origin\/main\)/,
      )
      assert.deepStrictEqual(w.opened(), [], 'nothing is created while the answer is awaited')
      yield* inBox(answer(message?.id as string, reply))
      yield* TestClock.adjust('100 millis')
      return yield* Fiber.join(starting)
    })

  it.effect('an approval starts the child and is kept, so the same child is not proposed twice', () => {
    const w = world()
    return Effect.gen(function* () {
      const r = yield* proposed(w, 'approve')
      assert.strictEqual(r.failure, null, r.err)
      assert.strictEqual(w.opened().length, 1)
      assert.deepStrictEqual([...(w.approvals.get(THEME) ?? [])], [89])
      // The same child again: started at once, with no new proposal.
      const again = yield* w.lntt(w.child())
      assert.strictEqual(again.failure, null, again.err)
      assert.strictEqual(w.opened().length, 2)
      assert.strictEqual((yield* inBox(pending('orchestrator'))).length, 0)
      assert.notInclude(again.err, 'sent to the orchestrator')
    }).pipe(Effect.provide(w.layer))
  })

  for (const [reply, why] of [
    ['not yet: #84 merges first', 'an answer that does not approve stops the start, with the reason'],
    ['yes, but not #89 yet', 'an answer that adds a condition does not approve'],
  ] as const) {
    it.effect(why, () => {
      const w = world()
      return Effect.gen(function* () {
        const r = yield* proposed(w, reply)
        assert.strictEqual(r.failure, `not approved by the orchestrator: ${reply}`)
        assert.deepStrictEqual(w.opened(), [])
        assert.strictEqual(w.approvals.get(THEME), undefined)
      }).pipe(Effect.provide(w.layer))
    })
  }
})

describe('the marker of who a branch reports to', () => {
  it.effect('is written before the host starts: a start that fails still leaves it', () => {
    const w = world()
    return Effect.gen(function* () {
      w.host.fails = 'the terminal did not start'
      const r = yield* w.lntt({ issues: [89] })
      assert.strictEqual(r.failure, 'the terminal did not start')
      const [marker] = w.markers()
      assert.deepStrictEqual(marker, { branch: marker?.branch, issue: 89, to: 'orchestrator' })
      assert.match(marker?.branch as string, /^[a-z]+\/89\//)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('one that cannot be written is a warning: the start goes on', () => {
    const w = world()
    return Effect.gen(function* () {
      w.state.mailbox = new MailboxFailed({ message: 'the mailbox is not a directory' })
      const r = yield* w.lntt({ issues: [89] })
      assert.strictEqual(r.failure, null, r.err)
      assert.match(
        r.err,
        /^lntt worktree start: could not record who [a-z]+\/89\/\S+ reports to: the mailbox is not a directory$/m,
      )
      assert.strictEqual(w.opened().length, 1)
      assert.strictEqual(JSON.parse(r.out).issue, 89)
    }).pipe(Effect.provide(w.layer))
  })
})

describe('the jobs a start hands its host', () => {
  it.effect('each on its base, asked once per kind; a --base given is used for every issue', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* w.lntt({ issues: [84, 89] })
      assert.deepStrictEqual(
        w.opened().map((job) => job.base),
        ['origin/main', 'origin/main'],
      )
      assert.deepStrictEqual(w.bases.asked, ['new'])
      yield* w.lntt({ issues: [84, 89], base: 'feat/84/x' })
      assert.deepStrictEqual(
        w.opened().map((job) => job.base),
        ['origin/main', 'origin/main', 'origin/feat/84/x', 'origin/feat/84/x'],
      )
      assert.deepStrictEqual(w.bases.asked, ['new', 'feat/84/x'])
    }).pipe(Effect.provide(w.layer))
  })

  it.effect(
    'a hotfix (by its label) goes on the base Bases gives a hotfix, the default branch; the candidate’s rules reach the bases',
    () => {
      const w = world({ delivery: { candidate: { base: 'main', prefix: 'candidate/' } } })
      return Effect.gen(function* () {
        w.bases.new = 'origin/candidate/13'
        const r = yield* w.lntt({ issues: [89, 90] })
        assert.strictEqual(r.failure, null, r.err)
        assert.deepStrictEqual(
          w.opened().map((job) => [job.issue, job.base]),
          [
            [89, 'origin/candidate/13'],
            [90, 'origin/main'],
          ],
        )
        assert.deepStrictEqual(w.bases.asked, ['new', 'hotfix'])
        assert.deepStrictEqual(w.bases.rules, { base: 'main', prefix: 'candidate/' })
      }).pipe(Effect.provide(w.layer))
    },
  )

  it.effect('with --no-agent no agent is started: its brief is printed after the line of the worktree', () => {
    const w = world()
    return Effect.gen(function* () {
      const r = yield* w.lntt({ issues: [89], noAgent: true })
      assert.strictEqual(w.opened()[0]?.agent, null)
      const [line, ...rest] = r.out.split('\n')
      assert.strictEqual(JSON.parse(line as string).agent, null)
      assert.match(rest.join('\n'), /^\nYou are working on issue #89/)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('plain git starts no agent: the command to start it, in the worktree, comes before the brief', () => {
    const w = world(CONFIG, 'git')
    return Effect.gen(function* () {
      const r = yield* w.lntt({ issues: [89] })
      assert.strictEqual(w.opened()[0]?.agent, null)
      assert.notMatch(briefOf(w.opened()[0]), /orca/)
      const [, , command] = r.out.split('\n')
      assert.strictEqual(command, 'claude  # in /repo/.worktrees/feat-89-board-status-released-issues')
    }).pipe(Effect.provide(w.layer))
  })
})

describe('what stops a start before anything is created', () => {
  it.effect('an issue GitHub cannot read', () => {
    const w = world()
    return Effect.gen(function* () {
      const missing = yield* w.lntt({ issues: [89, 404] })
      assert.match(missing.failure ?? '', /issues\/404 failed: HTTP 404/)
      assert.deepStrictEqual(w.opened(), [])
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('an agent that cannot take what was asked', () => {
    const w = world()
    return Effect.gen(function* () {
      const r = yield* w.lntt({ issues: [89], given: { kind: 'opencode', effort: 'high' } })
      assert.match(r.failure ?? '', /opencode takes no effort from the command line/)
      assert.deepStrictEqual(w.opened(), [])
    }).pipe(Effect.provide(w.layer))
  })
})
