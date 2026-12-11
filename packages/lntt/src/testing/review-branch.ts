// A branch under review, for the specs of the review area: feat/1/x one commit past main, a code reviewer
// and a verifier, and every port of the area in memory. Each run is a command of its own on what the runs
// before it left.

import * as ConfigProvider from 'effect/ConfigProvider'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as TestConsole from 'effect/testing/TestConsole'
import { ChecksMemory } from '../check/adapters/memory.ts'
import { Checks } from '../check/ports/checks.ts'
import { type ConfigWorld, ProjectConfigMemory } from '../config/adapters/memory.ts'
import { CheckedOutMemory, MailboxMemory, mailboxState } from '../messages/adapters/memory.ts'
import type { Started } from '../messages/domain/rules.ts'
import { MailboxFailed } from '../messages/ports/mailbox.ts'
import { AgentsMemory, type AgentsState } from '../review/adapters/agents-memory.ts'
import { FollowUpIssuesMemory, type IssuesState } from '../review/adapters/follow-up-issues-memory.ts'
import { KeepAwakeMemory, type KeepAwakeState } from '../review/adapters/keep-awake-memory.ts'
import { LedgerMemory, ledgerState } from '../review/adapters/ledger-memory.ts'
import { PromptTextsMemory } from '../review/adapters/prompt-texts-memory.ts'
import { branchHistory, LOCK_DIR } from '../review/adapters/reviewed-branch-memory.ts'
import { ReviewedTreeMemory } from '../review/adapters/reviewed-tree-memory.ts'
import { type ProgressState, RoundProgressMemory } from '../review/adapters/round-progress-memory.ts'
import { SubagentsMemory, type SubagentsState } from '../review/adapters/subagents-memory.ts'
import { allow } from '../review/app/allow.ts'
import { reply } from '../review/app/reply.ts'
import { type RoundOptions, round } from '../review/app/round.ts'
import type { AgentQuestion } from '../review/domain/agent.ts'
import type { AuthorReply } from '../review/domain/endings.ts'
import type { ClosedFinding } from '../review/domain/ledger.ts'
import type { ReviewOutcome } from '../review/domain/outcome.ts'
import type { ReviewState } from '../review/domain/state.ts'
import { LockFilesMemory, lockFilesState, PidsMemory } from '../worktree/adapters/memory.ts'
import { lockPath } from '../worktree/domain/holder.ts'
import { TEMPLATES } from './templates.ts'

export const BRANCH = 'feat/1/x'
export const BOX = '/repo/.git/lntt-messages'
// This process, and another that is running.
export const SELF = 4242
export const LIVE = 200

// A branch's state as a round writes it: `findings` its last round's, `extra` anything else.
export const stateOf = (findings: ReviewState['result']['findings'] = [], extra: Record<string, unknown> = {}) =>
  ({
    branch: BRANCH,
    round: 1,
    reviewed: 'abc1234',
    rounds: [{ round: 1, head: 'abc1234', tokens: 1500, usd: 0.01, noTokens: [], noUsd: [] }],
    result: {
      base: 'main',
      head: 'abc1234',
      findings,
      refuted: [],
      closed: [],
      failed: [],
      partial: [],
      skipped: [],
      blocking: ['blocker', 'warning'],
      tokens: 1500,
      cost: 0.01,
    },
    ...extra,
  }) as unknown as ReviewState

// A confirmed blocker, as a round saves it.
export const SAVED_BLOCKER = {
  id: 'f1',
  lens: 'code',
  severity: 'blocker',
  path: 'a.ts',
  line: 1,
  what: 'wrong',
  action: 'fix',
  verdict: 'confirmed',
} as unknown as ReviewState['result']['findings'][number]

// What the reviewer and the verifier answer for one confirmed finding.
export const BLOCKER = { REVIEW: '- [blocker] a.ts:1 — wrong — fix', VERIFY: 'confirmed\na.ts:1 shows it' }
export const WARNING = { REVIEW: '- [warning] a.ts:1 — w — a', VERIFY: 'confirmed\np' }

const CONFIG = () => ({
  delivery: {
    review: {
      reviewers: {
        decisions: { with: [] },
        tests: { with: [] },
        code: { with: [{ kind: 'claude', model: 'sonnet' }] },
      },
      verify: { with: [{ kind: 'claude', model: 'opus' }] },
    } as Record<string, unknown>,
  },
})

// The agents by the kind of question they get (REVIEW, VERIFY, REPLY), which picks the answer, by model
// first. A kind or kind_model in `fails` fails with `boom`; one in `minutes` (by kind_model, or model)
// answers after that many minutes of the Clock.
function reviewers() {
  const kind = ({ prompt }: AgentQuestion) =>
    prompt.startsWith('You are reviewing') ? 'REVIEW' : prompt.startsWith('You are checking') ? 'VERIFY' : 'REPLY'
  const model = ({ agent }: AgentQuestion) => agent.model ?? ''
  const named = (q: AgentQuestion) => `${kind(q)} ${model(q)}`
  const given = {
    answers: {} as Record<string, string>,
    fails: new Set<string>(),
    minutes: {} as Record<string, number>,
    // Runs as an agent answers: what a reviewer does to the working tree.
    during: () => {},
  }
  let answered = 0
  const state: AgentsState = {
    answer: (q) => {
      given.during()
      const keys = [`${kind(q)}_${model(q)}`, kind(q)] as const
      if (keys.some((key) => given.fails.has(key))) return new Error(`${q.agent.kind} exited 1: boom`)
      const text = given.answers[keys[0]] ?? given.answers[keys[1]] ?? 'no findings'
      return { text, session: q.session ?? `sess-${model(q)}-${++answered}`, cost: 0.01, tokens: 1500 }
    },
    after: (q) => given.minutes[`${kind(q)}_${model(q)}`] ?? given.minutes[model(q)] ?? 0,
  }
  const { asked, released, layer } = AgentsMemory(state)
  return Object.assign(given, {
    layer,
    asked,
    // Each question asked, with the session it resumes; each agent released before it answered.
    calls: () => asked.map((q) => `${named(q)}${q.session ? ` --resume ${q.session}` : ''}`),
    released: () => released.map(named),
    cannotStart: (...problems: string[]) => {
      state.problems = problems
    },
  })
}

export function reviewWorld() {
  const repo = branchHistory()
  repo.commit({ 'a.ts': 'export const a = 1' }, 'base')
  repo.switch(BRANCH, true)
  repo.commit({ 'a.ts': 'export const a = 2' }, 'change')
  const agent = reviewers()
  const ledger = ledgerState()
  const progress: ProgressState = { events: null }
  const locks = lockFilesState()
  const mailbox = mailboxState()
  const issues: IssuesState = { numbers: { 12: 'issue' }, asked: [] }
  const awake: KeepAwakeState = { asked: 0 }
  const subagents: SubagentsState = { shown: false, heard: [] }
  const config: ConfigWorld = { data: CONFIG(), invalid: null }
  const project = {
    env: {} as Record<string, string>,
    // lntt's own prompt texts, or why they cannot be read.
    texts: TEMPLATES as typeof TEMPLATES | Error,
    // A bug of lntt, where the results of lntt check are asked.
    defect: false,
    // lntt check's results for the lenses named after its areas.
    checks: {} as Record<string, string>,
    // A mailbox that cannot be found (outside a git repository).
    noMailbox: false,
  }
  const checks = ChecksMemory(() => project.checks)
  // The ports of one command, on what the world holds now.
  const ports = () =>
    Layer.mergeAll(
      agent.layer,
      repo.layer,
      LedgerMemory(ledger),
      RoundProgressMemory(progress),
      ReviewedTreeMemory(() => repo.tree('HEAD')),
      KeepAwakeMemory(awake),
      FollowUpIssuesMemory(issues),
      SubagentsMemory(subagents),
      PromptTextsMemory(project.texts),
      project.defect
        ? Layer.succeed(Checks)(Checks.of({ lenses: () => Effect.die(new Error('a bug of lntt')) }))
        : checks.layer,
      ProjectConfigMemory(config).layer,
      MailboxMemory(project.noMailbox ? new MailboxFailed({ message: 'not a git repository' }) : BOX, mailbox),
      CheckedOutMemory({ worktrees: [] }),
      LockFilesMemory(locks),
      PidsMemory({ self: SELF, running: [LIVE] }),
    )
  type Ports = Layer.Success<ReturnType<typeof ports>>
  // One command: what it answers, or why it failed, with what it printed.
  const run = <A, E extends { readonly message: string }>(command: Effect.Effect<A, E, Ports>) =>
    Effect.gen(function* () {
      const result = yield* Effect.result(command)
      const out = (yield* TestConsole.logLines).join('\n')
      const err = (yield* TestConsole.errorLines).join('\n')
      return result._tag === 'Success'
        ? { answer: result.success, failed: null, out, err }
        : { answer: null, failed: result.failure.message, out, err }
    }).pipe(
      // Fresh: each command is a process with its own terminal.
      Effect.provide(
        Layer.mergeAll(
          Layer.suspend(ports),
          Layer.fresh(TestConsole.layer),
          ConfigProvider.layer(ConfigProvider.fromEnvRecord(project.env)),
        ),
      ),
    )
  // One that ends with an outcome, 'failed' when it fails.
  const ending = <E extends { readonly message: string }>(command: Effect.Effect<ReviewOutcome, E, Ports>) =>
    Effect.map(run(command), ({ answer, out, err }) => ({ ended: answer ?? ('failed' as const), out, err }))

  return {
    repo,
    agent,
    ledger,
    progress,
    locks,
    mailbox,
    issues,
    awake,
    subagents,
    config,
    project,
    checked: checks.asked,
    ports,
    run,
    round: (options: Partial<RoundOptions> = {}) => ending(round({ base: 'main', plan: false, ...options })),
    reply: (id: string, said: string | AuthorReply) =>
      ending(reply(id, typeof said === 'string' ? { kind: 'answer', text: said } : said)),
    allow: (rounds: number) => ending(allow(rounds)),
    // The branch's state and its closed findings, as saved.
    state: (branch = BRANCH) => JSON.parse(ledger.states.get(branch) as string) as ReviewState,
    closed: (branch = BRANCH) =>
      (JSON.parse(ledger.closed.get(branch) as string) as { closed: ClosedFinding[] }).closed,
    putState: (state: unknown, branch = BRANCH) =>
      ledger.states.set(branch, typeof state === 'string' ? state : JSON.stringify(state)),
    putClosed: (closed: unknown[], branch = BRANCH) => ledger.closed.set(branch, JSON.stringify({ branch, closed })),
    events: () => progress.events ?? [],
    locked: () => locks.files.has(lockPath(LOCK_DIR)),
    hold: (text: string) => locks.files.set(lockPath(LOCK_DIR), { text, touchedAt: 0 }),
    // The branch reports to the role `to`, as lntt worktree start records it.
    parent: (to: string, issue: number | null) =>
      mailbox.markers.set(BRANCH, { marker: { branch: BRANCH, to, issue } as Started, at: 0 }),
    sent: () => [...mailbox.messages.values()].sort((a, b) => a.path.localeCompare(b.path)),
    withConfig(change: (review: Record<string, unknown>) => void) {
      const data = CONFIG()
      change(data.delivery.review)
      config.data = data
    },
  }
}

// Until `n` agents have been asked.
export const started = (w: ReturnType<typeof reviewWorld>, n: number) =>
  Effect.gen(function* () {
    while (w.agent.asked.length < n) yield* Effect.yieldNow
  })
