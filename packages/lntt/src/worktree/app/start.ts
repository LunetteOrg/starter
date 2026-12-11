// `lntt worktree start`: an agent on an issue, in a workspace of its own, on the host the session
// runs in (docs/adr/worktree-tooling.md). Every issue is read and named, its base resolved and its
// brief filled before anything is created; then each workspace is opened by the Host, with a marker
// in the mailbox saying who its agent reports to.
//
// It asks only for ports: the host (Host), the workspaces (Workspace), the briefs' templates
// (Briefs), the bases (Bases), the approved children (Approvals), the issues (BranchIssues), the
// mailbox (Mailbox), the project's configuration (ProjectConfig), the terminal (Console).

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { branchName, branchRules, checkBranch, nameFromIssue } from '../../branch/domain/convention.ts'
import { BranchIssues } from '../../branch/ports/branch-issues.ts'
import { isHotfix } from '../../ci/domain/candidate.ts'
import { candidateConfigOf } from '../../ci/domain/candidate-config.ts'
import { ProjectConfig } from '../../config/ports/project-config.ts'
import type { Started as Marker } from '../../messages/domain/rules.ts'
import { Mailbox } from '../../messages/ports/mailbox.ts'
import { agentArgs, shellLaunch } from '../domain/agent.ts'
import { childBrief, coordinatorBrief, renderBrief, withPrompt } from '../domain/brief.ts'
import { agentFor, type Config } from '../domain/coordinator.ts'
import { marker, type Start, type StartCommand } from '../domain/start.ts'
import { Approvals } from '../ports/approvals.ts'
import { Bases } from '../ports/bases.ts'
import { Briefs } from '../ports/briefs.ts'
import { Host, StartFailed } from '../ports/host.ts'
import { Workspace } from '../ports/workspace.ts'
import { passTheGate } from './gate.ts'

const plain = <A>(run: () => A) =>
  Effect.try({
    try: run,
    catch: (error) => new StartFailed({ message: error instanceof Error ? error.message : String(error) }),
  })

const say = (line: string) => Console.error(`lntt worktree: ${line}`)

// A marker that cannot be written costs the review limit its message, not the start: it is said.
const recordMarker = (started: Marker) =>
  Effect.flatMap(Mailbox, (mailbox) => mailbox.recordStarted(started)).pipe(
    Effect.catch((error) =>
      Console.error(`lntt worktree start: could not record who ${started.branch} reports to: ${error.message}`),
    ),
  )

// What every host branches from: --base as given (origin/<base>, else <base>: a sibling's branch
// may exist only here), else the project's base, asked once per kind: a hotfix (branch prefix or
// label) stays on the default branch.
const startBase = Effect.fnUntraced(function* (given: string | undefined, data: Record<string, unknown>) {
  const bases = yield* Bases
  if (given !== undefined) {
    const ref = yield* bases.given(given)
    return (_hotfix: boolean) => Effect.succeed(ref)
  }
  const candidate = candidateConfigOf(data)
  const rules = candidate ? { base: candidate.base, prefix: candidate.prefix } : null
  const resolved = new Map<boolean, string>()
  return (hotfix: boolean) =>
    Effect.gen(function* () {
      const known = resolved.get(hotfix)
      if (known !== undefined) return known
      const base = yield* bases.project(rules, hotfix ? 'hotfix' : 'new')
      yield* say(base.said)
      resolved.set(hotfix, base.ref)
      return base.ref
    })
})

// Whether the theme has a coordinator worktree: the one `lntt worktree start --coordinator` left
// its marker for. A child started with --theme for the context and the Size alone has none, and
// reports to the orchestrator.
const hasCoordinator = Effect.fnUntraced(function* (theme: string) {
  const found = yield* (yield* Mailbox).startedBy(branchName('chore', null, theme))
  return found?.issue === null && found.theme === theme
})

export const startWork = Effect.fnUntraced(function* (parsed: StartCommand) {
  const { coordinator, theme } = parsed
  const host = yield* Host
  const workspace = yield* Workspace
  const data = yield* (yield* ProjectConfig).data
  const config = data as Config
  const agent = yield* plain(() =>
    coordinator
      ? agentFor(config, { role: 'coordinator' }, parsed.given)
      : agentFor(config, { role: 'child', ...(parsed.size ? { size: parsed.size } : {}) }, parsed.given),
  )
  // Refused before anything is created: what the agent cannot take.
  yield* plain(() => {
    agentArgs(agent)
    shellLaunch(agent)
  })
  const root = yield* workspace.main
  const base = yield* startBase(parsed.base, data)
  const candidate = candidateConfigOf(data)
  const ruleset = branchRules(data)
  const cli = host.kind === 'orca' ? yield* host.cli : null
  const brief = yield* (yield* Briefs).templates
  const wherever = (branch: string) =>
    host.kind === 'orca' ? 'the worktree this session starts in' : `${root}/.worktrees/${branch.replace(/\//g, '-')}`
  const launched = parsed.noAgent || host.kind === 'git' ? null : agent
  const issues = yield* BranchIssues

  // Every issue is read and named before anything is created: a batch either starts whole or not
  // at all.
  const jobs: Start[] = []
  const coordinated = theme !== undefined && (yield* hasCoordinator(theme))
  if (theme && !coordinator && !coordinated) {
    yield* Console.error(
      `lntt worktree start: theme ${theme} has no coordinator worktree: the children report to the orchestrator`,
    )
  }
  if (coordinator) {
    const themeName = theme as string
    const branch = branchName('chore', null, themeName)
    const check = checkBranch(branch, ruleset)
    if (!check.ok) return yield* new StartFailed({ message: `${branch} is not a valid name: ${check.reason}` })
    const listed = []
    for (const issue of parsed.issues) listed.push({ issue, title: (yield* issues.read(issue)).title })
    jobs.push({
      issue: null,
      title: `Theme ${themeName}`,
      branch,
      base: yield* base(false),
      agent: launched,
      root,
      brief: withPrompt(
        coordinatorBrief(brief, {
          theme: themeName,
          worktree: wherever(branch),
          branch,
          issues: listed,
          approved: parsed.approve,
          config,
          orca: cli,
        }),
        parsed.prompt,
      ),
    })
  } else {
    for (const issue of parsed.issues) {
      const read = yield* issues.read(issue)
      const branch = nameFromIssue(issue, {}, read)
      const check = checkBranch(branch, ruleset)
      if (!check.ok)
        return yield* new StartFailed({ message: `#${issue}: ${branch} is not a valid name: ${check.reason}` })
      const worktree = wherever(branch)
      const common = { issue, title: read.title, branch, worktree }
      const hotfix =
        candidate !== null && isHotfix(candidate, { headRef: branch, labels: read.labels.map((l) => l.name) })
      jobs.push({
        issue,
        title: read.title,
        branch,
        base: yield* base(hotfix),
        agent: launched,
        root,
        ...(parsed.parent ? { parent: parsed.parent } : {}),
        brief: withPrompt(
          yield* plain(() =>
            theme
              ? childBrief(brief, common, {
                  theme,
                  coordinator: coordinated,
                  ...(parsed.context ? { context: parsed.context } : {}),
                  workflow: parsed.workflow,
                  orca: cli,
                })
              : renderBrief(brief, undefined, common),
          ),
          parsed.prompt,
        ),
      })
    }
  }
  if (coordinator && parsed.approve.length > 0) yield* (yield* Approvals).approve(theme as string, parsed.approve)
  // The gate is the coordinator's: with none, the orchestrator is the one starting.
  if (!coordinator && theme && coordinated) yield* passTheGate(config, theme, jobs, parsed.size, parsed.pollMs)

  for (const job of jobs) {
    // Before the host starts: a start that fails once the worktree exists still leaves it. A second
    // start of a coordinator that fails must not take the live one's marker with it.
    const earlier = coordinator ? yield* (yield* Mailbox).startedBy(job.branch) : null
    const reports = marker(job, coordinator, theme, coordinated)
    yield* recordMarker(reports)
    const started = yield* host.open(job).pipe(
      // A coordinator whose start failed is none: later children of the theme must not wait on it.
      // The marker of an earlier start of it stays.
      Effect.tapError(() =>
        !coordinator
          ? Effect.void
          : earlier
            ? recordMarker(earlier)
            : Effect.flatMap(Mailbox, (mailbox) => mailbox.forgetStarted(job.branch)).pipe(Effect.ignore),
      ),
    )
    // The worktree exists: the marker learns its folder, where the child stays alive whatever
    // branch it checks out next (docs/adr/coordinator-mode.md). Its folder as the workspaces name
    // it: a host's path through a symlink (/tmp on macOS) would match none of them.
    if (started.path !== null) yield* recordMarker({ ...reports, worktree: yield* workspace.folder(started.path) })
    yield* Console.log(JSON.stringify(started))
    // Nobody was asked to start an agent: the command and the brief are for the person who will.
    if (job.agent === null) {
      const launch = shellLaunch(agent) ?? [agent.kind, ...agentArgs(agent)].join(' ')
      const command = host.kind === 'git' ? `${launch}  # in ${started.path}\n\n` : ''
      yield* Console.log(`\n${command}${job.brief}`)
    }
  }
})
