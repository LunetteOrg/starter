import { assert, describe, it } from '@effect/vitest'
import * as ConfigProvider from 'effect/ConfigProvider'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import * as PlatformError from 'effect/PlatformError'
import { type ChildProcess, ChildProcessSpawner } from 'effect/process'
import * as Sink from 'effect/Sink'
import * as Stream from 'effect/Stream'
import * as TestClock from 'effect/testing/TestClock'
import * as TestConsole from 'effect/testing/TestConsole'
import { Checks } from '../check/ports/checks.ts'
import { ProjectConfigMemory } from '../config/adapters/memory.ts'
import { MailboxFilesAt } from '../messages/adapters/files.ts'
import { CheckedOutMemory } from '../messages/adapters/memory.ts'
import { MailboxFailed } from '../messages/ports/mailbox.ts'
import { Gh, GhError } from '../platform/gh.ts'
import { Git, GitError } from '../platform/git.ts'
import { branchKey } from '../review-store.ts'
import { memoryFileSystem } from '../testing/file-system.ts'
import { TEMPLATES } from '../testing/templates.ts'
import { LockFilesFs } from '../worktree/adapters/lock-files.ts'
import { lockPath } from '../worktree/domain/holder.ts'
import { Pids } from '../worktree/ports/lock-files.ts'
import { AgentsProcesses } from './adapters/agents-processes.ts'
import { PromptTextsMemory } from './adapters/prompt-texts-memory.ts'
import { command, type ReviewCommand } from './command.ts'
import type { AuthorReply } from './domain/endings.ts'
import type { ClosedFinding } from './domain/ledger.ts'
import type { ReviewState } from './domain/state.ts'
import { PlaceInvalid } from './place.ts'
import { makeStore, ReviewStore } from './store.ts'

const ROOT = '/repo'
const GIT_DIR = '/repo/.git'
const STORE = '/repo/.git/lntt-review'
const BOX = '/repo/.git/lntt-messages'
const PROGRESS = `${GIT_DIR}/lntt-review.progress`
const SELF = 4242

// The project's configuration, as review-cli.test.ts's: a code reviewer and a verifier.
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

type Tree = Record<string, string>

// A repository in memory: commits on branches, each a whole tree, and the working tree's state:
// `checkout` hears the tree HEAD names after each commit and switch.
function repository(checkout: (tree: Tree) => void = () => {}) {
  const commits = new Map<string, { parent: string | null; tree: Tree; subject: string }>()
  const branches = new Map<string, string>()
  let current: string | null = 'main'
  let detached: string | null = null
  let count = 0
  const repo = {
    dirty: '',
    // What each read of a range asked: the operation, the range and the tree its attributes come from.
    reads: [] as [string, string, string | undefined][],
    // Whether the clone has fetched origin: then origin/<branch> is the branch.
    fetched: false,
    commit(tree: Tree, subject = 'change') {
      const parent = repo.head()
      const id = `c${++count}`
      commits.set(id, { parent, tree: { ...(parent ? commits.get(parent)?.tree : {}), ...tree }, subject })
      if (current) branches.set(current, id)
      checkout(repo.tree('HEAD'))
      return id
    },
    head: () => (current ? (branches.get(current) ?? null) : detached),
    switch(branch: string, create = false) {
      if (create) branches.set(branch, repo.head() as string)
      current = branch
      detached = null
      checkout(repo.tree('HEAD'))
    },
    detach() {
      detached = repo.head()
      current = null
    },
    ancestors(id: string | null) {
      const seen: string[] = []
      for (let at = id; at; at = commits.get(at)?.parent ?? null) seen.push(at)
      return seen
    },
    tree: (rev: string) =>
      commits.get(rev === 'HEAD' ? (repo.head() as string) : (branches.get(rev) ?? rev))?.tree ?? {},
  }
  // origin/<branch> is the branch once the clone has fetched, and nothing before.
  const resolve = (rev: string): string | null => {
    if (rev.startsWith('origin/')) return repo.fetched ? resolve(rev.slice('origin/'.length)) : null
    return rev === 'HEAD' ? repo.head() : (branches.get(rev) ?? (commits.has(rev) ? rev : null))
  }
  const ok = <A>(value: A) => Effect.succeed(value)
  const fail = (args: string[]) => Effect.fail(new GitError({ args, output: 'unknown revision' }))
  const ends = (range: string) => range.split('..') as [string, string]
  const changed = (range: string) => {
    const [from, to] = ends(range)
    const a = repo.tree(from)
    const b = repo.tree(to)
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((path) => a[path] !== b[path]).sort()
  }
  // `git diff -U0` as touchedLines reads it: one hunk per line that differs.
  const written = (range: string) => {
    const [from, to] = ends(range)
    return changed(range)
      .flatMap((path) => {
        const a = (repo.tree(from)[path] ?? '').split('\n')
        const b = (repo.tree(to)[path] ?? '').split('\n')
        const hunks = b.flatMap((line, i) =>
          a[i] === line ? [] : [`@@ -${i + 1},${a[i] === undefined ? 0 : 1} +${i + 1},1 @@`, `+${line}`],
        )
        return [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, ...hunks]
      })
      .join('\n')
  }
  // A read of a range, noted in repo.reads.
  const read = <A>(name: string, range: string, attrs: string | undefined, answer: (range: string) => A) => {
    repo.reads.push([name, range, attrs])
    return answer(range)
  }
  const layer = () =>
    Git.memory({
      status: Effect.sync(() => repo.dirty),
      branch: Effect.sync(() => current ?? 'HEAD'),
      short: (rev) => Effect.suspend(() => (resolve(rev) ? ok(resolve(rev) as string) : fail(['rev-parse', rev]))),
      subject: (rev) => Effect.sync(() => commits.get(resolve(rev) as string)?.subject ?? ''),
      current: Effect.sync(() => current ?? ''),
      originHead: ok(null),
      verify: (rev) => Effect.sync(() => resolve(rev.replace(/\^\{commit\}$/, '').replace(/^refs\/remotes\//, ''))),
      root: ok(ROOT),
      gitDir: ok(GIT_DIR),
      commonDir: ok(GIT_DIR),
      mergeBase: (a, b) =>
        Effect.sync(() => {
          const of = repo.ancestors(resolve(b))
          return repo.ancestors(resolve(a)).find((id) => of.includes(id)) as string
        }),
      isAncestor: (a, b) => Effect.sync(() => repo.ancestors(resolve(b)).includes(a)),
      changed: (range, attrs) => Effect.sync(() => read('changed', range, attrs, changed)),
      diff: (range, attrs) => Effect.sync(() => read('diff', range, attrs, written)),
      written: (range, attrs) => Effect.sync(() => read('written', range, attrs, written)),
    })
  return Object.assign(repo, { layer })
}

const encode = (text: string) => new TextEncoder().encode(text)

// The agents as review-cli.test.ts's fake claude: the kind of prompt it reads (REVIEW, VERIFY,
// REPLY) picks its answer, by model first; a kind or kind_model in `fails` exits 1 with `boom`.
// The shell finds every CLI on the PATH but those in `missing`. An agent in `minutes` (by
// kind_model, or model) answers after that many minutes of the Clock; `released` names each
// agent whose process was released, in order.
function agents() {
  const state = {
    answers: {} as Record<string, string>,
    fails: new Set<string>(),
    calls: [] as string[],
    awake: [] as string[][],
    // caffeinate as the machine has it: there, not installed, or not allowed to start.
    caffeinate: 'there' as 'there' | 'NotFound' | 'PermissionDenied',
    missing: new Set<string>(),
    minutes: {} as Record<string, number>,
    released: [] as string[],
    prompts: [] as string[],
    // Runs as an agent answers: what a reviewer does to the working tree.
    during: () => {},
  }
  const spawn = (command: ChildProcess.Command) =>
    Effect.gen(function* () {
      if (command._tag !== 'StandardCommand') return yield* Effect.die('a piped command')
      const args = command.args.map(String)
      if (command.command === 'caffeinate') {
        if (state.caffeinate !== 'there')
          return yield* PlatformError.systemError({
            _tag: state.caffeinate,
            module: 'ChildProcess',
            method: 'spawn',
            pathOrDescriptor: 'caffeinate',
          })
        state.awake.push([...args, `detached=${command.options.detached}`])
      }
      const input = command.options.stdin
      const prompt = Stream.isStream(input)
        ? yield* Stream.mkString(Stream.decodeText(input as Stream.Stream<Uint8Array>))
        : ''
      const kind = prompt.startsWith('You are reviewing')
        ? 'REVIEW'
        : prompt.startsWith('You are checking')
          ? 'VERIFY'
          : 'REPLY'
      const model = args[args.indexOf('--model') + 1]
      const resume = args.indexOf('--resume')
      let stdout = ''
      let code = 0
      if (command.command === 'sh') code = state.missing.has(args[2] ?? '') ? 1 : 0
      if (command.command === 'claude') {
        state.prompts.push(prompt)
        state.calls.push(`${kind} ${model}${resume >= 0 ? ` --resume ${args[resume + 1]}` : ''}`)
        state.during()
        if (state.fails.has(kind) || state.fails.has(`${kind}_${model}`)) code = 1
        else
          stdout = JSON.stringify({
            result: state.answers[`${kind}_${model}`] ?? state.answers[kind] ?? 'no findings',
            session_id: resume >= 0 ? args[resume + 1] : `sess-${model}-${state.calls.length}`,
            is_error: false,
            total_cost_usd: 0.01,
            usage: { input_tokens: 1000, output_tokens: 500 },
          })
      }
      const minutes =
        command.command === 'claude' ? (state.minutes[`${kind}_${model}`] ?? state.minutes[model ?? '']) : undefined
      if (minutes !== undefined)
        yield* Effect.addFinalizer(() => Effect.sync(() => state.released.push(`${kind} ${model}`)))
      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(state.calls.length + 1),
        exitCode:
          minutes === undefined
            ? Effect.succeed(ChildProcessSpawner.ExitCode(code))
            : Effect.as(Effect.sleep(Duration.minutes(minutes)), ChildProcessSpawner.ExitCode(code)),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        stdin: Sink.drain,
        stdout: Stream.make(encode(stdout)),
        stderr: Stream.make(encode(code === 0 ? '' : 'boom\n')),
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void),
      })
    })
  const layer = Layer.succeed(ChildProcessSpawner.ChildProcessSpawner)(ChildProcessSpawner.make(spawn))
  return Object.assign(state, { layer })
}

// A worktree with a branch feat/1/x one commit past main, the project's configuration, and the
// state store under its git directory: each run of `lntt` is a fresh process on the same files.
function world() {
  const fs = memoryFileSystem({ dirs: [GIT_DIR] })
  // The working tree is the tree HEAD names: what a reviewer reads, and a finding cites.
  const repo = repository((tree) => {
    for (const path of [...fs.files.keys()])
      if (path.startsWith(`${ROOT}/`) && !path.startsWith(`${GIT_DIR}/`)) fs.files.delete(path)
    for (const [path, text] of Object.entries(tree)) fs.files.set(`${ROOT}/${path}`, { text, mtime: 0 })
  })
  repo.commit({ 'a.ts': 'export const a = 1' }, 'base')
  repo.switch('feat/1/x', true)
  repo.commit({ 'a.ts': 'export const a = 2' }, 'change')
  const agent = agents()
  const project = {
    config: CONFIG() as Record<string, unknown>,
    env: {} as Record<string, string>,
    invalid: null as string | null,
    // The place of the state store that cannot be resolved, as resolvePlace refuses it.
    placeInvalid: null as string | null,
    // lntt's own prompt texts, or why they cannot be read.
    texts: TEMPLATES as typeof TEMPLATES | Error,
    // A bug of lntt, where lntt check's areas are reached last before the agents.
    defect: false,
    // lntt check's results for the lenses named after its areas, and the times it ran.
    checks: {} as Record<string, string>,
    checked: 0,
    areas: [] as string[][],
    // A mailbox that cannot be found (outside a git repository).
    noMailbox: false,
    // What gh answers of an issue: its page, or the error it prints.
    issue: { url: 'https://github.com/o/r/issues/12' } as { url: string } | { error: string },
    asked: [] as { repo: string; number: number }[],
  }
  const checked = Layer.succeed(Checks)(
    Checks.of({
      lenses: (areas) =>
        project.defect
          ? Effect.die(new Error('a bug of lntt'))
          : Effect.sync(() => {
              project.checked++
              project.areas.push([...areas])
              return Object.fromEntries(areas.map((area) => [area, project.checks[area] ?? '[]']))
            }),
    }),
  )
  // The configuration as the loader gives it, or its failure for a file that does not validate.
  const config = ProjectConfigMemory({
    get data() {
      return project.config
    },
    get invalid() {
      return project.invalid
    },
  }).layer
  const pids = Layer.succeed(Pids)(Pids.of({ self: SELF, visible: () => Effect.succeed(false) }))
  // One run of `lntt review`: its exit code, stdout and stderr.
  const lntt = (parsed: ReviewCommand) =>
    Effect.gen(function* () {
      const code = yield* command(parsed)
      const out = (yield* TestConsole.logLines).join('\n')
      const err = (yield* TestConsole.errorLines).join('\n')
      return { code, out, err }
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          (project.placeInvalid === null
            ? ReviewStore.memory(STORE, GIT_DIR)
            : Layer.effect(ReviewStore)(
                makeStore({
                  dir: Effect.fail(new PlaceInvalid({ message: project.placeInvalid })),
                  gitDir: Effect.succeed(GIT_DIR),
                }),
              )
          ).pipe(Layer.provideMerge(fs.layer)),
          repo.layer(),
          Gh.memory({
            issueLink: (query) =>
              Effect.suspend(() => {
                project.asked.push(query)
                const { issue } = project
                return 'url' in issue
                  ? Effect.succeed({ title: 't', url: issue.url })
                  : Effect.fail(new GhError({ args: ['api'], output: issue.error }))
              }),
          }),
          checked,
          MailboxFilesAt(project.noMailbox ? new MailboxFailed({ message: 'not a git repository' }) : BOX).pipe(
            Layer.provide(fs.layer),
          ),
          CheckedOutMemory({ worktrees: [] }),
          config,
          pids,
          LockFilesFs.pipe(Layer.provide(fs.layer)),
          AgentsProcesses(project.env).pipe(Layer.provideMerge(agent.layer)),
          PromptTextsMemory(project.texts),
          Path.layer,
          // Fresh: each run is a process with its own terminal.
          Layer.fresh(TestConsole.layer),
          ConfigProvider.layer(ConfigProvider.fromEnvRecord(project.env)),
        ),
      ),
    )
  const read = <A>(path: string) => JSON.parse(fs.text(path) as string) as A
  return {
    fs,
    repo,
    agent,
    project,
    lntt,
    round: (options: { base?: string; plan?: boolean } = {}) =>
      lntt({ kind: 'round', base: options.base ?? 'main', plan: options.plan ?? false }),
    reply: (id: string, reply: string | AuthorReply) =>
      lntt({ kind: 'reply', id, reply: typeof reply === 'string' ? { kind: 'answer', text: reply } : reply }),
    allow: (rounds: number) => lntt({ kind: 'allow', rounds }),
    state: (branch = 'feat/1/x') => read<ReviewState>(`${STORE}/state/${branchKey(branch)}.json`),
    hasState: (branch = 'feat/1/x') => fs.files.has(`${STORE}/state/${branchKey(branch)}.json`),
    ledger: (branch = 'feat/1/x') =>
      read<{ branch: string; closed: ClosedFinding[] }>(`${STORE}/ledger/${branchKey(branch)}.json`),
    ledgerText: (branch = 'feat/1/x') => fs.text(`${STORE}/ledger/${branchKey(branch)}.json`),
    putLedger: (text: string, branch = 'feat/1/x') => fs.put(`${STORE}/ledger/${branchKey(branch)}.json`, text),
    putState: (state: unknown, branch = 'feat/1/x') =>
      fs.put(`${STORE}/state/${branchKey(branch)}.json`, JSON.stringify(state)),
    events: () =>
      (fs.text(PROGRESS) ?? '')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown> & { type: string }),
    locked: () => fs.files.has(lockPath(GIT_DIR)),
    // The branch reports to `marker`, as lntt worktree start records it.
    parent: (marker: Record<string, unknown>) =>
      fs.put(`${BOX}/started/feat%2F1%2Fx.json`, JSON.stringify({ branch: 'feat/1/x', ...marker })),
    // The messages sent to the orchestrator, oldest first: their paths and texts.
    sent: () =>
      [...fs.files.entries()]
        .filter(([path]) => path.startsWith(`${BOX}/to-orchestrator/`))
        .filter(([path]) => !path.endsWith('.answer.md'))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([path, file]) => ({ path, text: file.text })),
    withConfig(change: (review: Record<string, unknown>) => void) {
      const config = CONFIG()
      change(config.delivery.review)
      project.config = config
    },
  }
}

const BLOCKER = { REVIEW: '- [blocker] a.ts:1 — wrong — fix', VERIFY: 'confirmed\na.ts:1 shows it' }
const WARNING = { REVIEW: '- [warning] a.ts:1 — w — a', VERIFY: 'confirmed\np' }

describe('lntt review, a round', () => {
  it.effect(
    'a clean round: exit 0, the commit it reviews on its first line, its summary on stdout, the head saved as reviewed',
    () => {
      const w = world()
      return Effect.gen(function* () {
        const r = yield* w.round()
        assert.strictEqual(r.code, 0, r.err)
        assert.match(r.out, /^lntt review: feat\/1\/x: round 1 of 4, reviewed c2, clean; 0 open, 0 replied, 0 closed/)
        assert.strictEqual(
          r.err.split('\n')[0],
          'lntt review: reviewing c2 change (feat/1/x)',
          'the commit it reviews, first',
        )
        assert.match(r.err, /the diff goes to: anthropic \(claude\)/)
        assert.strictEqual(w.state().reviewed, 'c2')
        assert.deepStrictEqual(w.agent.calls, ['REVIEW sonnet'])
        assert.strictEqual(w.locked(), false, 'the lock goes with the round')
      })
    },
  )

  it.effect("a round and a reply that cannot read lntt's prompt texts fail with that line, exit 1", () => {
    const w = world()
    Object.assign(w.agent.answers, BLOCKER)
    return Effect.gen(function* () {
      w.project.texts = new Error('agents/review/reply.md cannot be read')
      const round = yield* w.round()
      assert.strictEqual(round.code, 1)
      assert.match(round.err, /^lntt review: error: agents\/review\/reply\.md cannot be read$/m)
      assert.deepStrictEqual(w.agent.calls, [])
      assert.strictEqual(w.locked(), false)
      assert.strictEqual(w.hasState(), false)
      w.project.texts = TEMPLATES
      yield* w.round()
      const calls = w.agent.calls.length
      w.project.texts = new Error('agents/review/reply.md cannot be read')
      const reply = yield* w.reply('f1', 'wrong')
      assert.strictEqual(reply.code, 1)
      assert.match(reply.err, /^lntt review: error: agents\/review\/reply\.md cannot be read$/m)
      assert.strictEqual(w.agent.calls.length, calls, 'no agent is asked')
      assert.strictEqual(w.locked(), false)
    })
  })

  it.effect(
    'refused: a configuration that does not validate, a dirty tree, a detached HEAD; each an error line and event',
    () => {
      const w = world()
      return Effect.gen(function* () {
        w.project.invalid = 'delivery.review.timeoutMinutes must be >= 1'
        const bad = yield* w.round()
        assert.strictEqual(bad.code, 1)
        assert.match(bad.err, /^lntt review: error: [\s\S]*timeoutMinutes must be >= 1/m)
        assert.strictEqual(w.hasState(), false, 'no round on the defaults')
        w.project.invalid = null

        w.repo.dirty = ' M a.ts'
        const dirty = yield* w.round()
        assert.strictEqual(dirty.code, 1)
        assert.match(dirty.err, /^lntt review: error: the working tree has uncommitted changes/m)
        assert.deepStrictEqual(
          w.events().map((e) => e.type),
          ['error'],
          'a round that cannot start leaves an error event for the band, in a file of its own',
        )
        w.repo.dirty = ''

        w.repo.detach()
        assert.match((yield* w.round()).err, /HEAD is detached/)
        assert.strictEqual(w.locked(), false)
      })
    },
  )

  it.effect('--plan prints the plan and what cannot start, takes no lock and starts nothing', () => {
    const w = world()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.reviewers = {
          ...(review.reviewers as object),
          code: {
            with: [
              { kind: 'claude', model: 'sonnet' },
              { kind: 'opencode', model: 'x/y' },
            ],
          },
        }
      })
      w.agent.missing.add('opencode')
      const plan = yield* w.round({ plan: true })
      assert.strictEqual(plan.code, 0, plan.err)
      assert.match(plan.err, /round 1, first round: c1\.\.c2, 1 files\n {2}code: claude sonnet, opencode x\/y/)
      assert.match(plan.err, /cannot start opencode x\/y: opencode is not on the PATH/)
      assert.deepStrictEqual(w.agent.calls, [])
      assert.strictEqual(w.fs.text(PROGRESS), undefined, 'no progress file')
      const real = yield* w.round()
      assert.strictEqual(real.code, 1, 'a real round refuses')
      assert.match(real.err, /error: cannot start opencode x\/y/)
    })
  })

  it.effect(
    'a delivery.review the schema accepts with a lens no one ships and no brief is refused at the round',
    () => {
      const w = world()
      return Effect.gen(function* () {
        w.project.config = {
          delivery: { review: { reviewers: { custom: { with: [{ kind: 'claude', model: 'sonnet' }] } } } },
        }
        const run = yield* w.round()
        assert.strictEqual(run.code, 1)
        assert.match(
          run.err,
          /^lntt review: error: delivery\.review\.reviewers\.custom needs a brief: no lens custom ships$/m,
        )
        assert.strictEqual(w.hasState(), false)
      })
    },
  )

  it.effect('a place of the state store that cannot be resolved is an error line, exit 1', () => {
    const w = world()
    return Effect.gen(function* () {
      w.project.placeInvalid =
        "the operator profile's review.stateDir must be an absolute path or start with ~: relative/dir"
      const run = yield* w.round()
      assert.strictEqual(run.code, 1)
      assert.match(
        run.err,
        /^lntt review: error: the operator profile's review\.stateDir must be an absolute path or start with ~: relative\/dir$/m,
      )
    })
  })

  it.effect('--plan: an error leaves the progress file of the last round alone', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* w.round()
      const before = w.fs.text(PROGRESS)
      w.project.invalid = 'delivery.review.timeoutMinutes must be >= 1'
      assert.strictEqual((yield* w.round({ plan: true })).code, 1)
      assert.strictEqual(w.fs.text(PROGRESS), before)
    })
  })

  it.effect('the progress goes to stderr with tokens, and to the progress file in order, with its pid', () => {
    const w = world()
    return Effect.gen(function* () {
      Object.assign(w.agent.answers, BLOCKER)
      const r = yield* w.round()
      assert.strictEqual(r.code, 1)
      assert.match(r.err, /lntt review: done code · claude sonnet in \d+s \(1\.5k tokens\)/)
      assert.match(
        r.err,
        /round 1 done in \d+s: 1 findings, 0 refuted, 0 failed, 0 partial, 0 skipped, 0 closed, 3k tokens/,
      )
      const events = w.events()
      assert.deepStrictEqual(
        events.map((e) => [e.type, e.phase ?? e.round ?? '', e.total ?? e.outcome ?? '']),
        [
          ['round', 1, ''],
          ['phase', 'reviewers', 1],
          ['start', 'reviewers', ''],
          ['end', 'reviewers', 'done'],
          ['phase', 'verify', 1],
          ['start', 'verify', ''],
          ['end', 'verify', 'done'],
          ['done', 1, ''],
        ],
      )
      assert.ok(events.every((e) => typeof e.t === 'number'))
      assert.strictEqual(events[0]?.pid, SELF)
      assert.strictEqual(events.at(-1)?.tokens, 3000)
      assert.strictEqual(events[3]?.tokens, 1500)
    })
  })

  it.effect('the progress names the Claude Code session that started the round, or none', () => {
    const w = world()
    return Effect.gen(function* () {
      for (const [id, expected] of [
        ['session-1', 'session-1'],
        [undefined, null],
        ['', null],
      ] as const) {
        w.project.env = id === undefined ? {} : { CLAUDE_CODE_SESSION_ID: id }
        yield* w.round()
        assert.strictEqual(w.events()[0]?.session, expected)
      }
    })
  })

  it.effect('the Mac is kept awake while lntt runs: caffeinate -w its own pid, in a group of its own', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* w.round()
      assert.deepStrictEqual(w.agent.awake, [['-i', '-w', String(SELF), 'detached=true']])
    })
  })

  it.effect('a reviewer that fails: exit 1, listed in failed, and the range is read again next time', () => {
    const w = world()
    return Effect.gen(function* () {
      w.agent.fails.add('REVIEW')
      const r = yield* w.round()
      assert.strictEqual(r.code, 1)
      assert.match(r.err, /^lntt review: failed code · claude sonnet in \d+s: claude exited 1: boom$/m)
      assert.match(w.state().result.failed[0]?.error ?? '', /claude exited 1: boom/)
      assert.strictEqual(w.state().reviewed, null)
      w.agent.fails.clear()
      assert.match((yield* w.round()).err, /round 2, no round read the whole branch/)
    })
  })

  it.effect('every round reads the vendored paths as the merge base marks them, not as the branch does', () => {
    const w = world()
    return Effect.gen(function* () {
      assert.strictEqual((yield* w.round()).code, 0)
      w.repo.commit({ '.gitattributes': '* linguist-vendored\n', 'a.ts': 'export const a = 3' })
      w.repo.reads.length = 0
      assert.strictEqual((yield* w.round()).code, 0)
      assert.deepStrictEqual(w.repo.reads, [
        ['changed', 'c2..c3', 'c1'],
        ['diff', 'c2..c3', 'c1'],
        ['written', 'c1..c3', 'c1'],
      ])
    })
  })

  it.effect('a later round that fails keeps the commit the last good round read', () => {
    const w = world()
    return Effect.gen(function* () {
      assert.strictEqual((yield* w.round()).code, 0)
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      w.agent.fails.add('REVIEW')
      assert.strictEqual((yield* w.round()).code, 1)
      assert.strictEqual(w.state().reviewed, 'c2')
    })
  })

  it.effect('a round that fails on another branch than the saved one keeps no reviewed commit', () => {
    const w = world()
    return Effect.gen(function* () {
      assert.strictEqual((yield* w.round()).code, 0)
      w.repo.switch('feat/2/y', true)
      w.repo.commit({ 'a.ts': 'export const a = 9' })
      w.agent.fails.add('REVIEW')
      yield* w.round()
      assert.deepStrictEqual([w.state('feat/2/y').branch, w.state('feat/2/y').reviewed], ['feat/2/y', null])
    })
  })

  it.effect('a branch that changes while the round runs makes the round fail', () => {
    const w = world()
    return Effect.gen(function* () {
      w.agent.during = () => {
        w.repo.dirty = ' M a.ts'
      }
      const r = yield* w.round()
      assert.strictEqual(r.code, 1)
      assert.match(w.state().result.failed.at(-1)?.error ?? '', /the branch moved from c2 during the round/)
    })
  })

  it.effect('an empty delta on a new branch saves round 1, and the branch reviewed before it keeps its round', () => {
    const w = world()
    return Effect.gen(function* () {
      assert.strictEqual((yield* w.round()).code, 0)
      w.repo.commit({ 'a.ts': 'export const a = 5' })
      assert.strictEqual((yield* w.round()).code, 0)
      assert.strictEqual(w.state().round, 2)
      w.repo.switch('main')
      w.repo.switch('feat/3/z', true)
      assert.strictEqual((yield* w.round()).code, 0)
      assert.strictEqual(w.events()[0]?.files, 0, 'the delta was empty')
      const own = w.state('feat/3/z')
      assert.deepStrictEqual([own.branch, own.round, own.rounds], ['feat/3/z', 1, []])
      assert.strictEqual(w.state().round, 2, 'the branch reviewed before keeps its round')
    })
  })

  it.effect("an empty delta on the branch's own state keeps its round and its costs", () => {
    const w = world()
    return Effect.gen(function* () {
      assert.strictEqual((yield* w.round()).code, 0)
      w.repo.commit({ 'a.ts': 'export const a = 5' })
      assert.strictEqual((yield* w.round()).code, 0)
      w.repo.commit({}, 'empty')
      assert.strictEqual((yield* w.round()).code, 0)
      assert.strictEqual(w.events()[0]?.files, 0, 'the delta was empty')
      assert.deepStrictEqual([w.state().round, w.state().rounds?.length], [2, 2])
    })
  })

  it.effect('with no caffeinate the round goes on; one that cannot start for another reason fails the round', () => {
    const w = world()
    return Effect.gen(function* () {
      w.agent.caffeinate = 'NotFound'
      assert.strictEqual((yield* w.round()).code, 0, 'not macOS, or not installed')
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      w.agent.caffeinate = 'PermissionDenied'
      const denied = yield* w.round()
      assert.strictEqual(denied.code, 1)
      assert.match(denied.err, /^lntt review: error: .*caffeinate/m)
      assert.deepStrictEqual(w.agent.calls, ['REVIEW sonnet'], 'no agent of the second round started')
    })
  })

  it.effect('a reviewed commit no longer in the branch (a rebase dropped it): the round reads the whole branch', () => {
    const w = world()
    return Effect.gen(function* () {
      assert.strictEqual((yield* w.round()).code, 0)
      yield* w.putState({ ...w.state(), reviewed: 'c99' })
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      const r = yield* w.round()
      assert.match(r.err, /round 2, c99 is no longer in the branch: the whole branch: c1\.\.c3, 1 files/)
    })
  })

  it.effect('a lens named after an area of lntt check reads its results; an empty delta runs no check', () => {
    const w = world()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.reviewers = {
          decisions: { with: [{ kind: 'claude', model: 'haiku' }] },
          tests: { with: [] },
          code: { with: [] },
        }
      })
      w.project.checks = { decisions: '[{"check":"decisions/index","status":"FAIL","marker":"CHECKED"}]' }
      const r = yield* w.round({ plan: true })
      assert.match(r.err, /before the reviewers: lntt check decisions/)
      assert.strictEqual(w.project.checked, 0, 'a plan runs no check')
      assert.strictEqual((yield* w.round()).code, 0)
      assert.strictEqual(w.project.checked, 1)
      assert.deepStrictEqual(w.project.areas, [['decisions']], 'only the lenses named after an area')
      assert.match(w.agent.prompts[0] ?? '', /CHECKED/, 'the reviewer reads the results')
      w.repo.commit({}, 'empty')
      yield* w.round()
      assert.strictEqual(w.project.checked, 1, 'an empty delta runs no check')
    })
  })

  it.effect('an optional reviewer that fails is reported as skipped and the round can be clean', () => {
    const w = world()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.reviewers = {
          decisions: { with: [] },
          tests: { with: [] },
          code: {
            with: [
              { kind: 'claude', model: 'sonnet' },
              { kind: 'claude', model: 'opus', optional: true },
            ],
          },
        }
        review.verify = false
      })
      w.agent.fails.add('REVIEW_opus')
      const r = yield* w.round()
      assert.strictEqual(r.code, 0, r.err)
      assert.strictEqual(w.state().result.skipped[0]?.agent, 'claude opus')
      assert.strictEqual(w.state().reviewed, 'c2', 'the next round reads only what comes after')
      assert.match(r.err, /lntt review: skipped code · claude opus/)
      assert.notMatch(r.err, /lntt review: failed/)
      assert.deepStrictEqual(
        w
          .events()
          .filter((e) => e.type === 'start')
          .map((e) => [e.label, e.optional]),
        [
          ['code · claude sonnet', false],
          ['code · claude opus', true],
        ],
      )
    })
  })
})

describe('lntt review, the base it compares the branch with', () => {
  const noBase = { kind: 'round', base: undefined, plan: false } as const

  it.effect("with no --base, the project's base, named on its line: origin/main with no delivery.candidate", () => {
    const w = world()
    return Effect.gen(function* () {
      w.repo.fetched = true
      const r = yield* w.lntt(noBase)
      assert.strictEqual(r.code, 0, r.err)
      assert.strictEqual(
        r.err.split('\n')[1],
        'lntt review: base origin/main: the default branch (no delivery.candidate)',
      )
    })
  })

  it.effect(
    'with a candidate GitHub cannot name, the round compares with origin/main and says the base may be wrong',
    () => {
      const w = world()
      return Effect.gen(function* () {
        w.repo.fetched = true
        w.project.config = {
          ...w.project.config,
          delivery: { ...(w.project.config.delivery as object), candidate: { prefix: 'candidate/' } },
        }
        const r = yield* w.lntt(noBase)
        assert.strictEqual(r.code, 0, r.err)
        assert.match(
          r.err,
          /^lntt review: the open candidate is unknown \(gh repository failed: not answered\): the base is origin\/main; give --base if the branch is on a candidate$/m,
        )
      })
    },
  )

  it.effect('a --base that names nothing, or a base the clone has not fetched: an error line, exit 1, no round', () => {
    const w = world()
    return Effect.gen(function* () {
      const named = yield* w.round({ base: 'nowhere' })
      assert.strictEqual(named.code, 1)
      assert.match(
        named.err,
        /^lntt review: error: no nowhere or origin\/nowhere to compare the branch with: run git fetch origin, or check --base$/m,
      )
      const unfetched = yield* w.lntt(noBase)
      assert.strictEqual(unfetched.code, 1)
      assert.match(unfetched.err, /no origin\/main in this clone: run git fetch origin, or give --base/)
      assert.deepStrictEqual(w.agent.calls, [], 'no agent asked')
      assert.strictEqual(w.hasState(), false)
    })
  })
})

describe('lntt review, the working tree the reviewers read', () => {
  it.effect("a lens's brief and a finding's line are read from the working tree", () => {
    const w = world()
    return Effect.gen(function* () {
      w.repo.commit({ 'docs/story.md': 'Tell the story of the change.' })
      w.withConfig((review) => {
        review.reviewers = {
          ...(review.reviewers as object),
          code: { with: [] },
          story: { brief: 'docs/story.md', with: [{ kind: 'claude', model: 'haiku' }] },
        }
      })
      w.agent.answers.REVIEW_haiku = [
        '- [warning] a.ts:1 — w — a',
        '- [warning] a.ts:9 — past the end — a',
        '- [warning] a.ts/x.ts:1 — under a file — a',
        '- [warning] ../out.ts:1 — outside the root — a',
      ].join('\n')
      w.agent.answers.VERIFY = 'confirmed\np'
      yield* w.round()
      assert.match(w.agent.prompts[0] ?? '', /Tell the story of the change\./)
      const state = w.state()
      assert.deepStrictEqual(
        state.result.findings.map((f) => [f.path, f.line, f.cited]),
        [
          ['../out.ts', 1, undefined],
          ['a.ts', 1, 'export const a = 2'],
          ['a.ts/x.ts', 1, undefined],
        ],
      )
      assert.deepStrictEqual(
        state.result.refuted.map((f) => f.proofs[0]?.proof),
        ['a.ts:9: no line 9: the file has 1 line'],
      )
    })
  })
})

describe('lntt review, a reply', () => {
  it.effect('kept by its reviewer, the finding stays open and reply exits 1', () => {
    const w = world()
    return Effect.gen(function* () {
      Object.assign(w.agent.answers, WARNING)
      yield* w.round()
      w.agent.answers.REPLY = 'kept\nstill wrong'
      const reply = yield* w.reply('f1', 'no')
      assert.strictEqual(reply.code, 1)
      assert.strictEqual(JSON.parse(reply.out).withdrawn, false)
      assert.strictEqual(w.state().result.findings[0]?.verdict, 'confirmed')
      assert.deepStrictEqual(w.state().result.findings[0]?.reply, { answer: 'no', withdrawn: false })
    })
  })

  it.effect('withdrawn by its reviewer, resumed in its session: closed in the ledger, the answer its proof', () => {
    const w = world()
    return Effect.gen(function* () {
      Object.assign(w.agent.answers, BLOCKER)
      yield* w.round()
      assert.deepStrictEqual(w.ledger().closed, [], 'a round with a finding open closes nothing yet')
      const session = w.state().result.findings[0]?.foundBy[0]?.session
      w.agent.answers.REPLY = 'withdrawn\nfair'
      const reply = yield* w.reply('f1', 'line 1 is the point')
      assert.strictEqual(reply.code, 0, reply.err)
      assert.strictEqual(w.agent.calls.at(-1), `REPLY sonnet --resume ${session}`)
      assert.deepStrictEqual(
        w.ledger().closed.map((c) => [c.id, c.outcome, c.proof]),
        [['f1', 'refuted', 'withdrawn by its reviewers after the answer: line 1 is the point']],
      )
      assert.strictEqual(w.locked(), false)
    })
  })

  it.effect('with two reviewers on a finding, it is withdrawn only when both withdraw it', () => {
    const w = world()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.reviewers = {
          decisions: { with: [] },
          tests: { with: [] },
          code: {
            with: [
              { kind: 'claude', model: 'sonnet' },
              { kind: 'claude', model: 'opus' },
            ],
          },
        }
        review.verify = false
      })
      w.agent.answers.REVIEW = WARNING.REVIEW
      yield* w.round()
      assert.strictEqual(w.state().result.findings[0]?.foundBy.length, 2)
      Object.assign(w.agent.answers, { REPLY_sonnet: 'withdrawn\nok', REPLY_opus: 'kept\nno' })
      const reply = yield* w.reply('f1', 'it is fine')
      assert.strictEqual(reply.code, 1)
      assert.deepStrictEqual(
        JSON.parse(reply.out).replies.map((x: { withdrawn: boolean }) => x.withdrawn),
        [true, false],
      )
    })
  })

  it.effect(
    'a reply to a finding no reviewer can take up is refused before any agent starts, and frees the lock',
    () => {
      const w = world()
      return Effect.gen(function* () {
        Object.assign(w.agent.answers, WARNING)
        yield* w.round()
        const saved = w.state()
        for (const [foundBy, refusal] of [
          [[{ agent: 'claude', session: null }], /f1: cannot resume claude; the person decides on this finding/],
          [[], /f1: no reviewer to answer/],
        ] as const) {
          ;(saved.result.findings[0] as { foundBy: unknown }).foundBy = foundBy
          yield* w.putState(saved)
          w.agent.calls.length = 0
          const r = yield* w.reply('f1', 'no')
          assert.strictEqual(r.code, 1)
          assert.match(r.err, refusal)
          assert.deepStrictEqual(w.agent.calls, [], 'no agent started')
          assert.strictEqual(w.locked(), false, 'the lock goes with the refusal')
        }
        assert.match((yield* w.reply('f9', 'no')).err, /error: no open finding f9 on this branch/)
      })
    },
  )
})

describe('lntt review, how a finding that does not block ends', () => {
  const NOTES = '- [note] a.ts:1 — n — a\n- [note] (no anchor) — m — a'

  it.effect(
    'a round with notes open exits 1; each dropped with a reason, the branch is clean with no new round',
    () => {
      const w = world()
      return Effect.gen(function* () {
        w.agent.answers.REVIEW = NOTES
        const r = yield* w.round()
        assert.strictEqual(r.code, 1, r.err)
        assert.match(r.out, /, not clean; 2 open \(0 blocking\),/)
        assert.deepStrictEqual([w.events().at(-1)?.clean, w.events().at(-1)?.open], [false, 2])
        const first = yield* w.reply('f1', 'the name is\n the API’s')
        assert.deepStrictEqual(
          [first.code, JSON.parse(first.out)],
          [0, { id: 'f1', outcome: 'dropped', reason: 'the name is the API’s' }],
        )
        assert.match((yield* w.reply('f1', 'again')).err, /error: no open finding f1 on this branch/)
        assert.strictEqual((yield* w.reply('f2', 'r')).code, 0)
        assert.deepStrictEqual(w.agent.calls, ['REVIEW sonnet'], 'no reviewer and no verifier is asked')
        // Nothing new to read: the branch is clean as its findings ended.
        w.agent.answers.REVIEW = 'no findings'
        const again = yield* w.round()
        assert.strictEqual(again.code, 0, again.err)
        assert.match(again.out, /, clean; 0 open, /)
      })
    },
  )

  it.effect('--fixed: refused with no commit since; then not clean until a round reads the commit', () => {
    const w = world()
    return Effect.gen(function* () {
      w.agent.answers.REVIEW = NOTES.split('\n')[0] as string
      yield* w.round()
      const early = yield* w.reply('f1', { kind: 'fixed' })
      assert.strictEqual(early.code, 1)
      assert.match(early.err, /error: f1: no commit since the round that found it/)
      const fix = w.repo.commit({ 'a.ts': 'export const a = 3' })
      const fixed = yield* w.reply('f1', { kind: 'fixed' })
      assert.deepStrictEqual([fixed.code, JSON.parse(fixed.out)], [0, { id: 'f1', outcome: 'fixed', commit: fix }])
      assert.strictEqual(w.state().unread, fix)
      w.agent.answers.REVIEW = 'no findings'
      w.agent.fails.add('REVIEW')
      const failed = yield* w.round()
      assert.strictEqual(failed.code, 1)
      assert.strictEqual(w.state().unread, fix, 'a round that failed has not read it')
      assert.include(failed.out, `not clean, no round has read the fix in ${fix}; 0 open`)
      w.agent.fails.clear()
      const read = yield* w.round()
      assert.strictEqual(read.code, 0, read.err)
      assert.strictEqual(w.state().unread, undefined)
    })
  })

  it.effect('--fixed in a commit a round has already read ends the finding at once', () => {
    const w = world()
    return Effect.gen(function* () {
      w.agent.answers.REVIEW = NOTES.split('\n')[0] as string
      yield* w.round()
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      w.agent.answers.REVIEW = 'no findings'
      assert.strictEqual((yield* w.round()).code, 1, 'the note is still open')
      assert.strictEqual((yield* w.reply('f1', { kind: 'fixed' })).code, 0)
      assert.strictEqual(w.state().unread, undefined)
    })
  })

  it.effect('a fix in a commit with no file to read stays unread until a round reads one', () => {
    const w = world()
    return Effect.gen(function* () {
      w.agent.answers.REVIEW = NOTES.split('\n')[0] as string
      yield* w.round()
      const empty = w.repo.commit({})
      assert.strictEqual((yield* w.reply('f1', { kind: 'fixed' })).code, 0)
      const calls = w.agent.calls.length
      assert.strictEqual((yield* w.round()).code, 1)
      assert.strictEqual(w.agent.calls.length, calls, 'no reviewer had anything to read')
      assert.strictEqual(w.state().unread, empty)
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      w.agent.answers.REVIEW = 'no findings'
      assert.strictEqual((yield* w.round()).code, 0)
      assert.strictEqual(w.state().unread, undefined)
    })
  })

  it.effect('--issue ends it with the issue, read on GitHub first; a number that names none changes nothing', () => {
    const w = world()
    return Effect.gen(function* () {
      w.agent.answers.REVIEW = NOTES
      yield* w.round()
      for (const [issue, refusal] of [
        [{ error: 'gh: Not Found (HTTP 404)' }, /error: no issue #12 in this repository$/m],
        [
          { error: 'error connecting to api.github.com' },
          /error: GitHub could not be asked whether issue #12 exists \(error connecting/,
        ],
        [{ url: 'https://github.com/o/r/pull/12' }, /error: #12 is a pull request, not an issue/],
      ] as const) {
        w.project.issue = issue
        const r = yield* w.reply('f1', { kind: 'issue', issue: 12 })
        assert.strictEqual(r.code, 1)
        assert.match(r.err, refusal)
        assert.deepStrictEqual(w.ledger().closed, [])
      }
      w.project.issue = { url: 'https://github.com/o/r/issues/12' }
      const r = yield* w.reply('f1', { kind: 'issue', issue: 12 })
      assert.deepStrictEqual([r.code, JSON.parse(r.out)], [0, { id: 'f1', outcome: 'followed-up', issue: 12 }])
      assert.deepStrictEqual(w.project.asked.at(-1), { repo: '{owner}/{repo}', number: 12 })
      assert.strictEqual(w.ledger().closed[0]?.issue, 12)
    })
  })

  it.effect('a blocking finding: --fixed is refused, --decided ends it as a person’s decision', () => {
    const w = world()
    return Effect.gen(function* () {
      Object.assign(w.agent.answers, BLOCKER)
      yield* w.round()
      const fixed = yield* w.reply('f1', { kind: 'fixed' })
      assert.match(fixed.err, /error: f1 is a blocking blocker: the next round says whether it is fixed/)
      const calls = w.agent.calls.length
      const decided = yield* w.reply('f1', { kind: 'decided', reason: 'accepted for now' })
      assert.strictEqual(decided.code, 0, decided.err)
      assert.deepStrictEqual(JSON.parse(decided.out), {
        id: 'f1',
        outcome: 'dropped',
        reason: 'accepted for now',
        decided: true,
      })
      assert.strictEqual(w.agent.calls.length, calls, 'no reviewer is asked')
      assert.strictEqual((yield* w.round()).code, 0)
    })
  })

  it.effect('a ledger an older lntt wrote: its accepted and pre-existing entries are open, and end by a reply', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* w.round()
      const old = { round: 1, severity: 'note', path: 'c.md', line: 2, what: 'old', cited: 'x' }
      yield* w.putLedger(
        JSON.stringify({
          branch: 'feat/1/x',
          closed: [
            { ...old, id: 'f1', outcome: 'accepted', reason: 'a note' },
            { ...old, id: 'f2', severity: 'blocker', outcome: 'pre-existing', reason: 'on a line' },
          ],
        }),
      )
      const open = yield* w.round()
      assert.strictEqual(open.code, 1)
      assert.match(open.out, /, not clean; 2 open \(0 blocking, 1 pre-existing\), 0 replied, 0 closed/)
      assert.match(open.out, /^ {2}f1 note c\.md:2 — old\n {2}pre-existing f2 blocker c\.md:2 — old$/m)
      assert.strictEqual((yield* w.reply('f1', 'no effect')).code, 0)
      assert.strictEqual((yield* w.reply('f2', 'out of date on purpose')).code, 0)
      assert.deepStrictEqual(
        w.ledger().closed.map((c) => [c.id, c.outcome, c.preexisting ?? false]),
        [
          ['f1', 'dropped', false],
          ['f2', 'dropped', true],
        ],
      )
      assert.strictEqual((yield* w.round()).code, 0)
    })
  })
})

describe('lntt review, the ledger of the findings the branch closed', () => {
  it.effect('a round that failed, or an empty delta, closes nothing', () => {
    const w = world()
    return Effect.gen(function* () {
      w.agent.answers.REVIEW = '- [warning] a.ts:1 — w — a'
      w.agent.fails.add('VERIFY')
      assert.strictEqual((yield* w.round()).code, 1)
      assert.strictEqual(w.ledgerText(), undefined, 'a failed verifier: nothing closed')
      w.agent.fails.clear()
      Object.assign(w.agent.answers, { REVIEW: 'no findings', VERIFY: 'refuted\nno' })
      assert.strictEqual((yield* w.round()).code, 0)
      assert.deepStrictEqual(
        w.ledger().closed.map((c) => [c.id, c.severity, c.outcome]),
        [['f1', 'warning', 'fixed']],
        'the warning the failed round left',
      )
      const before = w.ledgerText()
      assert.strictEqual((yield* w.round()).code, 0)
      assert.strictEqual(w.ledgerText(), before, 'an empty delta')
    })
  })

  it.effect('a ledger that names another branch is none; one that cannot be read is said and replaced', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* w.putLedger(JSON.stringify({ branch: 'feat/2/y', closed: [{ id: 'f1' }] }))
      Object.assign(w.agent.answers, { REVIEW: WARNING.REVIEW, VERIFY: 'refuted\nno' })
      assert.strictEqual((yield* w.round()).code, 0)
      assert.deepStrictEqual(w.state().result.closed, [])
      assert.strictEqual(w.ledger().branch, 'feat/1/x')
      for (const [i, text] of ['{"branch": "feat/1/x", "clo', '{"branch": "feat/1/x"}'].entries()) {
        yield* w.putLedger(text)
        w.repo.commit({ 'a.ts': `export const a = ${3 + i}` })
        const r = yield* w.round()
        assert.strictEqual(r.code, 0, r.err)
        assert.match(r.err, /ledger\/feat%2F1%2Fx\.json cannot be read: the branch starts a new ledger/)
      }
    })
  })

  it.effect('past delivery.review.warningRounds a confirmed warning stays open, and the author ends it', () => {
    const w = world()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.warningRounds = 1
      })
      Object.assign(w.agent.answers, WARNING)
      const first = yield* w.round()
      assert.strictEqual(first.code, 1, 'round 1: a warning blocks')
      assert.notMatch(first.err, /past delivery\.review\.warningRounds/)
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      const second = yield* w.round()
      assert.strictEqual(second.code, 1, 'open, so not clean')
      assert.deepStrictEqual(w.state().result.blocking, ['blocker'])
      assert.match(second.err, /round 2 is past delivery\.review\.warningRounds \(1\): only blockers block/)
      assert.deepStrictEqual(w.ledger().closed, [])
      const calls = w.agent.calls.length
      assert.strictEqual((yield* w.reply('f1', 'no caller passes it')).code, 0)
      assert.strictEqual(w.agent.calls.length, calls, 'no reviewer is asked')
      assert.deepStrictEqual(
        w.ledger().closed.map((c) => [c.id, c.outcome, c.reason]),
        [['f1', 'dropped', 'no caller passes it']],
      )
      w.repo.commit({ 'a.ts': 'export const a = 4' })
      Object.assign(w.agent.answers, BLOCKER)
      const blockers = yield* w.round()
      assert.strictEqual(blockers.code, 1, 'a blocker blocks past warningRounds too')
      assert.notMatch(blockers.err, /past delivery\.review\.warningRounds/)
    })
  })

  it.effect('a warningRounds not below maxRounds is said in the plan, and at the start of a round', () => {
    const w = world()
    return Effect.gen(function* () {
      w.withConfig((review) => Object.assign(review, { maxRounds: 2, warningRounds: 2 }))
      const warning =
        /^ {2}warning: delivery\.review\.warningRounds \(2\) is not below delivery\.review\.maxRounds \(2\)/m
      assert.match((yield* w.round({ plan: true })).err, warning)
      assert.match((yield* w.round()).err, warning)
    })
  })
})

describe('lntt review at delivery.review.maxRounds, and allow', () => {
  it.effect('the round past it does not start: exit 3, a limit line, what is still open, its event', () => {
    const w = world()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.maxRounds = 1
      })
      Object.assign(w.agent.answers, WARNING)
      assert.strictEqual((yield* w.round()).code, 1)
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      const calls = w.agent.calls.length
      const r = yield* w.round()
      assert.strictEqual(r.code, 3, r.err)
      assert.match(
        r.err,
        /^lntt review: limit: round 2 would pass delivery\.review\.maxRounds \(1\) on feat\/1\/x; still open: f1 \(warning, confirmed\)$/m,
      )
      assert.match(r.out, /^ {2}f1 warning confirmed a\.ts:1 — w$/m)
      assert.match(r.out, /^lntt review: feat\/1\/x: round 1 of 1, .*, round 2 refused at the limit; /)
      assert.strictEqual(w.agent.calls.length, calls, 'no agent started')
      assert.deepStrictEqual(w.events().at(-1), {
        ...w.events().at(-1),
        type: 'limit',
        round: 2,
        maxRounds: 1,
        allowed: 0,
        open: 1,
        failed: 0,
      })
      assert.strictEqual(w.events().at(-1)?.asked, undefined, 'a branch with no parent sends nothing')
      assert.deepStrictEqual(w.sent(), [])
    })
  })

  it.effect('a branch with a parent sends it what is open, in full, and says how to wait for the answer', () => {
    const w = world()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.maxRounds = 1
      })
      yield* w.parent({ to: 'orchestrator', issue: 326 })
      Object.assign(w.agent.answers, WARNING)
      yield* w.round()
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      const r = yield* w.round()
      assert.strictEqual(r.code, 3, r.err)
      const [first] = w.sent()
      assert.ok(first, 'one message to the orchestrator')
      const id = first.path.slice(`${BOX}/to-orchestrator/`.length, -'.md'.length)
      assert.match(id, /^\d{8}-\d{6}-issue-326-review-limit$/)
      assert.include(
        r.err,
        `lntt review: limit: sent ${id} to the orchestrator; wait with: pnpm exec lntt ask --wait ${id}`,
      )
      assert.deepStrictEqual(w.events().at(-1)?.asked, { id, to: 'orchestrator', path: first.path })
      assert.match(first.text.split('\n')[0] ?? '', /^#326 feat\/1\/x: lntt review limit, round 2 would pass/)
      assert.match(first.text, /^- f1 \[warning, confirmed\] a\.ts:1 — w — a$/m)

      // Not answered yet: the next refusal points at the same message, and sends none.
      const again = yield* w.round()
      assert.include(again.err, `limit: already sent ${id} to the orchestrator`)
      assert.strictEqual(w.sent().length, 1)

      // Answered, and a parent on no issue: a new message, whose first line starts with the branch.
      yield* w.fs.put(`${BOX}/to-orchestrator/${id}.answer.md`, 'more rounds\n')
      yield* w.parent({ to: 'orchestrator', issue: null })
      yield* TestClock.adjust('1 second')
      yield* w.round()
      assert.strictEqual(w.sent().length, 2)
      assert.match(w.sent()[1]?.text.split('\n')[0] ?? '', /^feat\/1\/x: lntt review limit, round 2 would pass/)

      // A mailbox that cannot be found has no parent: the limit still stops the round, and sends nothing.
      w.project.noMailbox = true
      const lost = yield* w.round()
      assert.strictEqual(lost.code, 3)
      assert.notInclude(lost.err, 'limit: sent')
      assert.strictEqual(w.sent().length, 2)
    })
  })

  it.effect('the open findings of the ledger are named at the limit, and sent with the others', () => {
    const w = world()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.maxRounds = 1
      })
      w.agent.answers.REVIEW = '- [note] a.ts:1 — n — act'
      assert.strictEqual((yield* w.round()).code, 1)
      const old = { round: 1, path: 'c.md', line: 2, what: 'old', cited: 'x', reason: 'r' }
      yield* w.putLedger(
        JSON.stringify({
          branch: 'feat/1/x',
          closed: [
            { ...old, id: 'f8', severity: 'warning', outcome: 'accepted' },
            { ...old, id: 'f9', severity: 'blocker', outcome: 'pre-existing' },
          ],
        }),
      )
      yield* w.parent({ to: 'orchestrator', issue: null })
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      const r = yield* w.round()
      assert.strictEqual(r.code, 3)
      assert.include(r.err, 'still open: f1 (note, unverified), f8 (warning, known), f9 (blocker, pre-existing)')
      const text = w.sent()[0]?.text ?? ''
      assert.include(text, '- f1 [note, unverified] a.ts:1 — n — act\n')
      assert.include(text, '- f8 [warning, known] c.md:2 — old\n')
      assert.include(text, '- f9 [blocker, pre-existing] c.md:2 — old')
    })
  })

  it.effect('a person allows more rounds for the branch, and the next round runs; refused before any round', () => {
    const w = world()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.maxRounds = 1
      })
      const refused = yield* w.allow(1)
      assert.strictEqual(refused.code, 1)
      assert.match(refused.err, /no round on feat\/1\/x yet/)
      assert.strictEqual(w.fs.text(PROGRESS), undefined, 'a refused allow starts no progress')
      assert.strictEqual(w.locked(), false, 'the lock goes with the refusal')

      assert.strictEqual((yield* w.round()).code, 0)
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      assert.strictEqual((yield* w.round()).code, 3)
      const allow = yield* w.allow(2)
      assert.strictEqual(allow.code, 0, allow.err)
      assert.match(allow.err, /feat\/1\/x may take 3 rounds: delivery\.review\.maxRounds \(1\) and 2 allowed/)
      assert.deepStrictEqual(
        w.events().map((e) => [e.type, e.allowed]),
        [['allow', 2]],
        'the band no longer shows the limit',
      )
      const r = yield* w.round()
      assert.strictEqual(r.code, 0, r.err)
      assert.strictEqual(w.state().allowed, 2, 'kept by the round')
      assert.strictEqual((yield* w.allow(1)).code, 0)
      assert.strictEqual(w.state().allowed, 3, 'added to what was allowed')
    })
  })

  it.effect('the rounds allowed count in the limit, and stay with their branch', () => {
    const w = world()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.maxRounds = 1
      })
      yield* w.round()
      yield* w.allow(1)
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      assert.strictEqual((yield* w.round()).code, 0)
      w.repo.commit({ 'a.ts': 'export const a = 4' })
      const r = yield* w.round()
      assert.strictEqual(r.code, 3, r.err)
      assert.match(r.err, /delivery\.review\.maxRounds \(1\) and 1 allowed on feat\/1\/x/)
      w.repo.switch('feat/2/y', true)
      w.repo.commit({ 'a.ts': 'export const a = 5' })
      assert.match((yield* w.allow(1)).err, /no round on feat\/2\/y yet/)
      assert.strictEqual((yield* w.round()).code, 0)
      assert.strictEqual(w.state('feat/2/y').allowed, undefined, 'a new branch starts with nothing allowed')
      assert.strictEqual(w.state().allowed, 1)
    })
  })

  it.effect('--plan names the limit; a run with no new commit is not a round and is not stopped', () => {
    const w = world()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.maxRounds = 1
      })
      assert.strictEqual((yield* w.round()).code, 0)
      assert.strictEqual((yield* w.round()).code, 0, 'nothing new to read')
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      const plan = yield* w.round({ plan: true })
      assert.strictEqual(plan.code, 0, plan.err)
      assert.match(plan.err, /limit: round 2 would pass delivery\.review\.maxRounds \(1\): it will not start/)
    })
  })
})

describe('lntt review, its lock and its errors', () => {
  it.effect('a round is refused while another command holds the lock, which it leaves with its progress', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* w.round()
      const progress = w.fs.text(PROGRESS)
      yield* w.fs.put(lockPath(GIT_DIR), '999 lntt review reply')
      // The holder is alive: Pids sees only SELF, so a fresh lock gives it the doubt.
      const r = yield* w.round()
      assert.strictEqual(r.code, 1)
      assert.match(r.err, /^lntt review: error: lntt review reply is already running in this worktree \(pid 999\)$/m)
      assert.strictEqual(w.fs.text(lockPath(GIT_DIR)), '999 lntt review reply')
      assert.strictEqual(w.fs.text(PROGRESS), `${progress}`, "the holder's progress file is left alone")
    })
  })

  it.effect('a state file that names another branch is an error, reported with its event', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* w.putState({ branch: 'feat/2/y', round: 1 })
      const r = yield* w.round()
      assert.strictEqual(r.code, 1)
      assert.match(
        r.err,
        /^lntt review: error: .*state\/feat%2F1%2Fx\.json cannot be read: pnpm exec lntt review status --clear removes it$/m,
      )
      assert.deepStrictEqual(
        w.events().map((e) => [e.type, e.message]),
        [['error', `${STORE}/state/feat%2F1%2Fx.json cannot be read: pnpm exec lntt review status --clear removes it`]],
      )
    })
  })

  it.effect('a defect writes its error line and event, frees the lock, and reaches the runner', () => {
    const w = world()
    return Effect.gen(function* () {
      w.project.defect = true
      const ending = yield* Effect.exit(w.round())
      assert.ok(ending._tag === 'Failure', 'the defect reaches the runner')
      assert.strictEqual(w.events().at(-1)?.type, 'error')
      assert.strictEqual(w.locked(), false)
    })
  })
})

describe('lntt review, the agents stopped: a deadline, a grace, an interrupt', () => {
  // Until `n` agents have started.
  const started = (w: ReturnType<typeof world>, n: number) =>
    Effect.gen(function* () {
      while (w.agent.calls.length < n) yield* Effect.yieldNow
    })

  it.effect('a round past roundTimeoutMinutes stops its agents and fails', () => {
    const w = world()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.roundTimeoutMinutes = 60
        review.timeoutMinutes = 180
        review.verify = false
      })
      w.agent.minutes.sonnet = 120
      const fiber = yield* Effect.forkChild(w.round())
      yield* started(w, 1)
      yield* TestClock.adjust(Duration.minutes(60))
      const r = yield* Fiber.join(fiber)
      assert.strictEqual(r.code, 1, r.err)
      assert.strictEqual(w.state().result.failed[0]?.error, 'the round took longer than 60 minutes')
      assert.deepStrictEqual(w.agent.released, ['REVIEW sonnet'])
      assert.strictEqual(w.locked(), false)
    })
  })

  it.effect('the deadline is the whole round: the verifiers have what the reviewers left of it', () => {
    const w = world()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.roundTimeoutMinutes = 60
        review.timeoutMinutes = 180
      })
      Object.assign(w.agent.answers, BLOCKER)
      w.agent.minutes.REVIEW_sonnet = 40
      w.agent.minutes.VERIFY_opus = 40
      const fiber = yield* Effect.forkChild(w.round())
      yield* started(w, 1)
      yield* TestClock.adjust(Duration.minutes(40))
      yield* started(w, 2)
      yield* TestClock.adjust(Duration.minutes(20))
      const r = yield* Fiber.join(fiber)
      assert.strictEqual(r.code, 1, r.err)
      assert.deepStrictEqual(w.state().result.failed, [
        { lens: 'verify f1', agent: 'claude opus', error: 'the round took longer than 60 minutes' },
      ])
      assert.deepStrictEqual(w.agent.released, ['REVIEW sonnet', 'VERIFY opus'])
    })
  })

  it.effect('a reply stops at the round deadline too', () => {
    const w = world()
    return Effect.gen(function* () {
      Object.assign(w.agent.answers, WARNING)
      yield* w.round()
      w.withConfig((review) => {
        review.roundTimeoutMinutes = 1
      })
      w.agent.minutes.REPLY_sonnet = 5
      const fiber = yield* Effect.forkChild(w.reply('f1', 'no'))
      yield* started(w, 3)
      yield* TestClock.adjust(Duration.minutes(1))
      const r = yield* Fiber.join(fiber)
      assert.strictEqual(r.code, 1, r.err)
      assert.match(r.out, /the round took longer than 1 minutes/)
      assert.deepStrictEqual(w.agent.released, ['REPLY sonnet'])
    })
  })

  it.effect('an optional agent still running a grace after the others answered is stopped, not awaited', () => {
    const w = world()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.reviewers = {
          ...(review.reviewers as object),
          code: {
            with: [
              { kind: 'claude', model: 'sonnet' },
              { kind: 'claude', model: 'opus', optional: true },
            ],
          },
        }
        review.verify = false
        review.optionalGraceMinutes = 2
      })
      w.agent.minutes.opus = 30
      const fiber = yield* Effect.forkChild(w.round())
      yield* started(w, 2)
      yield* TestClock.adjust(Duration.minutes(2))
      const r = yield* Fiber.join(fiber)
      assert.strictEqual(r.code, 0, r.err)
      assert.deepStrictEqual(w.state().result.skipped, [
        { lens: 'code', agent: 'claude opus', error: 'stopped: the other agents answered 120s before' },
      ])
      assert.deepStrictEqual(w.agent.released, ['REVIEW opus'])
    })
  })

  it.effect(
    'an interrupt releases the running agents, then the lock, and the agents waiting for a slot never start',
    () => {
      const w = world()
      return Effect.gen(function* () {
        w.withConfig((review) => {
          review.reviewers = {
            ...(review.reviewers as object),
            code: {
              with: [
                { kind: 'claude', model: 'sonnet' },
                { kind: 'claude', model: 'opus' },
              ],
            },
          }
          review.verify = false
          review.perProvider = 1
        })
        w.agent.minutes.sonnet = 30
        w.agent.minutes.opus = 30
        const fiber = yield* Effect.forkChild(w.round())
        yield* started(w, 1)
        assert.strictEqual(w.locked(), true)
        const exit = yield* Fiber.interrupt(fiber).pipe(Effect.andThen(Fiber.await(fiber)))
        assert.isTrue(Exit.hasInterrupts(exit))
        assert.deepStrictEqual(w.agent.calls, ['REVIEW sonnet'], 'the one waiting for the slot never started')
        assert.deepStrictEqual(w.agent.released, ['REVIEW sonnet'])
        assert.strictEqual(w.locked(), false, 'the lock goes once the agents are released')
      })
    },
  )
})
