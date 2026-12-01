#!/usr/bin/env node
// lntt — a Lunette project's configuration, its agent files and its CI, from the
// command line.
//
//   lntt path                 the configuration file in use
//   lntt validate             exit 0 when the file matches the schema
//   lntt get <key>            the value at a dotted key, as plain JSON
//   lntt set <key> <json>     set a dotted key, keeping the comments
//   lntt operator             the operator profile, merged, as plain JSON
//   lntt operator get <key>   one key of it
//   lntt operator sources     the files it was read from, in merge order
//   lntt sync                 write the managed block of AGENTS.md and the stubs of the shared
//                             skills in .agents/skills/ and .claude/skills/
//   lntt guide [<skill>]      a shared skill's guide, from this package; alone, the skills
//   lntt local app <name>     an app of local.apps, resolved for this worktree (port, url, commands)
//   lntt viewer detect        where the session runs and which viewer shows pages, with why
//   lntt viewer open <url>    open it there; exit 3 with the agent call when only the agent can
//   lntt browser [<app>] [--json] [--query <jq>]
//                             how an agent drives a browser on the app of local.apps in this
//                             worktree: the driver, why, and each operation as a shell
//                             command or a tool call; <app> may be omitted when there is one
//
//   lntt board sync [--apply | --check]
//                             the GitHub Project and the organization's issue types brought to
//                             the board section: missing fields, options and types added,
//                             colors, descriptions and views set, case-only renames made; what the
//                             API cannot do or is risky listed for the UI, with the steps.
//                             A dry run unless --apply; --check exits 1 when the board differs
//
//   lntt board ready [--apply]
//                             the issues of this repository at the board's first status,
//                             Ready-eligible or with what is missing; --apply moves the eligible
//                             ones to board.fields.status.ready
//
//   lntt hook typecheck       removed in 0.6.5 (the typecheck is the pre-commit's): says to run
//                             lntt sync, exit 0, to the Stop line a sync of 0.6.4 wrote
//
//   lntt refs [--cached] [<text>...]
//                             the issue and pull request references of the text (the arguments,
//                             else stdin) with their titles, from gh, cached for a day: one JSON
//                             object (repository, mentions with their positions, refs);
//                             --cached asks gh for no issue
//
//   lntt check [<area> [<check>]] [--base <ref>] [--json] [--query <jq>]
//                             what is checked without judgement, one area per review lens;
//                             alone, every area. Each check says PASS, FAIL or NOT RUN with
//                             its reason (INFO: printed, neither); exit 1 on a FAIL.
//                             --json: one line per result (area, check, status, path, line,
//                             message); --base: what the diff from the ref touches
//     agents-md               the managed block of AGENTS.md matches its source
//     skills                  every shared skill has its stub in .agents/skills/ and
//                             .claude/skills/, unedited, and no stub names a skill gone
//     decisions [structure]   the logs of recording: index and files both ways, references
//                             to records, append-only residues, file name, title, status;
//                             with --base, the diff inventory and the touched records' figures
//     decisions numbers [<file>...]
//                             every line carrying a figure, of the files or (--base) of the
//                             records the diff touches
//     tests [levels]          every test file at exactly one level of tests.levels, opening its
//                             level's harness; the pyramid and what the diff adds are INFO
//     tests focus             .only, a new .skip or todo, a test with no assertion
//     tests rules             the patterns tests.rules forbids in tests
//     tests touched           (needs --base) the changed lines and the tests that run them
//     tests mutate <path:line> --text <on the line> --to <mutated>
//                             applies the mutation in a scratch worktree, runs the tests that
//                             import the file: PASS killed (failing test), FAIL survived
//     body [--pr <n> | -]     the retrospective block of a pull request body (default: the
//                             current branch's, with gh; -: stdin): FAIL for a missing block, a
//                             missing, repeated or empty label; alone, lntt check does not run it
//     body template           the pull request template holds the block lntt pr block prints
//   lntt check cite <path:line>...
//                             what is on those lines; FAIL for a line or file that does not exist
//
//   lntt branch name --issue <n> [--type <type>] [--slug <slug>]
//                             the branch name for an issue: type/issue/slug, from its type
//                             or labels and its title (gh); --type and --slug override
//   lntt branch name --type <type> --slug <slug>
//                             the name for work without an issue: type/no-issue/slug
//   lntt branch check [--branch <name>]
//                             exit 1 when the branch (default: the current one) does not
//                             follow the convention, with the name it should have
//   lntt branch rename        rename the current branch to the convention, from the name a
//                             tool gave it or, in Orca, from the linked issue; never fails
//
//   lntt pr block             the empty retrospective block of delivery.pullRequest.retrospective,
//                             for the pull request template and the retrospective skill
//   lntt retro add --label <label> [--pr <n>] [--dry-run] <one sentence>
//                             append the item under the label (the configured one equal to it
//                             ignoring case, or the only one it starts) of the retrospective
//                             comment of the open candidate, or of pull request <n>; creates
//                             the comment when there is none; exit 1 with no open candidate
//
//   lntt dump [--json] [--query <jq>] [--harness <name>] [--model <id>] [-- <failing command>...]
//                             what a report on Lunette needs, redacted (home, remotes, emails,
//                             tokens, secrets): lntt and how it is installed, Node, the
//                             package manager, the OS, the harness, the model, the project's
//                             skills, template, hooks, @lntt packages and configuration, and the
//                             failing command run again with its output; Markdown, or one JSON
//                             object
//   lntt issue <draft.md | -> [--repo <owner/name>] [--dump <dump.json>] [--harness <name>]
//              [--model <id>] [--project <name>] [--comment <n>] [--send]
//                             the draft (# title, ## What happened, ## Pull requests,
//                             ## Proposal) and the dump as the report's fields, for
//                             cycle.retrospective.upstream.repository (exit 1 naming it when
//                             missing); printed, nothing sent, unless --send, which opens
//                             it (or comments on issue <n>) with gh and prints the URL.
//                             --repo: another repository, printed only, --send refused; an
//                             upstream that is the repository it runs in: nothing to send
//   lntt issue search [--repo <owner/name>] <words>...
//                             the open issues of that repository that match, one JSON line each
//
//   lntt review [--base <branch>] [--plan]
//                             one review round on the current branch: the lenses and agents of
//                             delivery.review, headless and read-only, then verifiers that try to
//                             refute each blocker and warning; a summary on stdout, exit 1 with
//                             findings, exit 3 past delivery.review.maxRounds (the round does not
//                             start)
//   lntt review reply <finding> <answer>
//                             the author's answer, to the sessions of the reviewers who found it
//   lntt review allow <rounds>
//                             more rounds for the current branch, past delivery.review.maxRounds
//   lntt review status [--json] [--query <jq>] [--clear]
//                             the worktree's review state: each level folded and a summary, the
//                             whole with --json, a part with a jq expression on that document;
//                             exit 0 clean, 1 to act on, 3 at the limit, 4 no round on this branch,
//                             2 a jq failure.
//                             --clear removes another or a merged branch's state, ledger, progress
//   lntt review cost [--json] [--query <jq>]
//                             what the current branch's rounds cost, from its review state: the
//                             line of the pull request's Review cost, or each round and the total
//
//   lntt worktree start --issue <n> [--issue <n>]... [--host orca|herdr|git]
//                       [--kind <agent>] [--model <id>] [--effort <level>] [--no-agent]
//                       [--base <branch>] [--prompt <text>]
//                             per issue: a worktree on its branch, the setup orca.yaml
//                             declares, and an agent (--kind, default claude; --model and
//                             --effort as that agent takes them) with the brief (agents/brief.md);
//                             one JSON line each. The host is the innermost one the
//                             session runs in (Herdr, Orca), else plain git, where the
//                             brief is printed for the person to start the agent;
//                             --prompt adds instructions of one's own after the brief
//                             (## Added at start). Each start records who the branch
//                             reports to (lntt-messages/started/<branch, URL-encoded>.json),
//                             read by lntt review
//
//   lntt worktree start --coordinator --theme <slug> --issue <n>... [--approve <n>]...
//                             a theme's coordinator: one worktree on no issue, the coordinator's
//                             brief (agents/coordinator.md), on coordinator.models.coordinator
//   lntt worktree start --theme <slug> --issue <n> [--parent <worktree>] [--context <file>]
//                       [--size XS|S|M|L|XL] [--workflow]
//                             a coordinator's child: the theme in its brief, the model of its
//                             Size, the gate (coordinator.gate) passed before anything is created
//
//   lntt ask --to <orchestrator|coordinator|child> [--issue <n>] [--theme <slug>] [--topic <slug>]
//            [--timeout <s>] <question | ->
//                             write a message under <git common dir>/lntt-messages/ and wait for
//                             its answer (polled every 20 s); stdout is the answer. --issue names
//                             a child's mailbox; to the orchestrator or a coordinator it tags the
//                             topic issue-<n>-
//   lntt ask --wait <id> [--timeout <s>]
//                             wait for the answer to a message already sent (the one lntt review
//                             sends at its limit); stdout is the answer
//   lntt inbox [--as <role>] [--issue <n>] [--theme <slug>] [--wait | --follow] [--timeout <s>]
//                             the unanswered messages to a role, one JSON line each; --wait returns
//                             at the first, --follow keeps printing new ones; both exit 3 when no
//                             child that reports to the role is alive
//   lntt answer <id> <text | ->
//                             reply to a message: the same name ending in .answer.md
//
//   lntt ci local [--event pull_request|push] [--base <branch>] [--job <key>]...
//                 [--list] [--strict] [--container] [--no-lock]
//
//     --event      what the cloud would see: a ready pull request into the base
//                  (default), or a push to it
//     --base       the pull request's base, or the branch pushed to (default:
//                  origin/HEAD's branch, else main)
//     --job        run only this job (`ci.yml/ci`, `circleci/test`); repeatable
//     --list       per job, what the cloud runs and what the local run does; runs nothing
//     --strict     fail when a step or job the cloud runs was not run locally
//     --container  run each job in the provider's local executor (act, circleci local
//                  execute) instead of on the host
//     --no-lock    run without waiting for the ci:local lock
//
//   The run starts only on a clean working tree: it checks the commit about to be pushed.
//   It queues on the ci:local lock (ci.local.lock), and a step that outlasts
//   ci.local.timeoutMinutes is stopped and fails with the machine's load.
//
//   lntt ci candidate [--pr <n>] [--event opened|ready_for_review|closed]
//                     [--head-ref <ref>] [--labels a,b] [--merged] [--dry-run]
//   lntt ci candidate --follow [--dry-run]
//
//     In Actions it reads the event (GITHUB_EVENT_PATH): a pull_request event, or a push
//     to the base. From a terminal, --pr reads the pull request with gh and does what the
//     workflow would do on its event, without following the base; --head-ref, --labels
//     and --merged override what was read, to try a case without creating it; --follow
//     (alone, with no pull request flag) does what a push to the base does: the open
//     candidate follows the base (rebased when no pull request is open into it, the
//     base merged into it otherwise), with the path and its reason printed. Without
//     --dry-run, --follow pushes the candidate right away from this clone (a force push
//     with a lease on the rebase path): run it with --dry-run first. --dry-run prints
//     every write and push instead of making it (the fetch, merge and rebase still run
//     on the local clone). Without delivery.candidate in the configuration it does
//     nothing.
//
//   lntt ci proved --job <name>... [--step <name>] [--workflow <file>] [--sha <sha>]
//                  [--before <sha>] [--branch <name>]
//
//     Whether a push's tree is one a pull request's run already proved green: the tree
//     of the pull request merged into --branch that --sha belongs to, --before (the
//     branch's tip before the push) an ancestor of its head, and a completed pull
//     request run of --workflow on that head with every --job green and, given --step,
//     that step green in each. In Actions the defaults are the push's own (GITHUB_SHA,
//     the event's before, GITHUB_REF_NAME, GITHUB_WORKFLOW_REF). It only reads. Exit 0
//     proved, 1 not proved (an API error included), 2 a usage error.
//
// --query <jq>, beside every --json: a jq expression on the document --json prints (on each
// line of lntt check's), its result instead: strings raw unless --json too, any other value
// compact, one per line. The command's exit code stays; a jq failure exits 2 with jq's
// message and nothing on stdout.
//
// Exit codes: 0 ok (the CI green), 1 a configuration error (the CI red), 2 a usage error.

import { argv } from 'node:process'
import { finish } from '../src/exit.ts'

// Every command ends through finish: stdout and stderr drain before the process exits, so a
// long document through a pipe arrives whole (src/exit.ts).
// `lntt board` and the configuration's commands run on effect/cli from src/main.ts, the entry
// point of the areas that have taken the shape of docs/adr/lntt-architecture.md; the other
// commands still dispatch from here.
const MAIN = new Set(['board', 'path', 'validate', 'get', 'set', 'operator'])
const args = argv.slice(2)
await finish(async () => {
  if (args[0] === 'ci') await (await import('../src/ci/cli.ts')).main(args.slice(1))
  else if (args[0] === 'branch') await (await import('../src/branch-cli.ts')).main(args.slice(1))
  else if (args[0] === 'pr') await (await import('../src/pull-request-cli.ts')).main(args.slice(1))
  else if (args[0] === 'retro') await (await import('../src/retro-cli.ts')).main(args.slice(1))
  else if (args[0] === 'hook') await (await import('../src/hook-cli.ts')).main(args.slice(1))
  else if (args[0] === 'refs') await (await import('../src/refs-cli.ts')).main(args.slice(1))
  else if (MAIN.has(args[0] ?? '')) await (await import('../src/main.ts')).main(args)
  else if (args[0] === 'check') await (await import('../src/check-cli.ts')).main(args.slice(1))
  else if (args[0] === 'review') await (await import('../src/review-cli.ts')).main(args.slice(1))
  else if (args[0] === 'worktree') await (await import('../src/worktree-cli.ts')).main(args.slice(1))
  else if (args[0] === 'dump' || args[0] === 'issue') {
    await (await import('../src/issue-cli.ts')).main(args[0], args.slice(1))
  } else if (args[0] === 'ask' || args[0] === 'inbox' || args[0] === 'answer') {
    await (await import('../src/messages-cli.ts')).main(args[0], args.slice(1))
  } else await (await import('../src/cli.ts')).main(args)
})
