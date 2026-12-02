# CI: how the starter checks a change

The cloud CI is GitHub Actions (`.github/workflows/`). The same checks run on the
author's machine with `pnpm ci:local`, which reads those workflow files and runs their
steps: there is no second list of commands to keep in step with them. How it reads
them and what it stands in for each step with is the tool's own documentation
([`lntt ci`](../../packages/lntt/README.md#ci-lntt-ci)); this page holds the rules the
team works by. The values are `ci.local` in [`.agents/config.jsonc`](../../.agents/config.jsonc).

## What runs where

Every cloud run costs minutes, and GitHub bills each job rounded up to the minute. The
CI runs where a machine other than the author's can catch something, and once per
batch for what is expensive ([delivery](./delivery.md) has the flow):

| Event | What runs |
|---|---|
| A draft, into any base | no CI in the cloud (only the candidate guard, below); `pnpm ci:local` on the machine |
| A ready pull request into a candidate, or into any branch other than `main` (a stacked pull request) | the minimal CI: frozen install, lint, typecheck, `lntt check` (the AGENTS.md block, the installed skills, the plugin settings, the decision logs), the branch name, `claude plugin validate`, one version for the packages and the plugin (`packages-version.mts check`), the tests but the scaffold level, unless the change touches `packages/create`; the retrospective block of the body, as a warning (not on a bot's pull request, `delivery.automated`) |
| The candidate's pull request into `main`, ready; a hotfix | the full CI: the minimal CI plus the scaffold level (`packages/create`) and its smoke; the body's retrospective block only on a hotfix (the candidate's block is its retrospective comment, which `lntt check body --pr <n>` checks before the candidate is marked ready, [delivery](./delivery.md#the-candidate)) |
| A push to `main` | the full CI, which gates a release, unless its tree is one a full CI has [already proved](#a-tree-already-proved) |
| A push to `main`, beside the CI job | the `sandbox-tests` job: the sandbox level's tests (`*.sandbox.ts`) on the [GitHub sandbox](#the-github-sandbox), one run at a time |
| A push to `main`, beside the CI | the [candidate automation](./delivery.md#the-candidate-automation) (`candidate.yml`), not CI: one short job that brings the open candidate, when there is one, up to date with `main` |
| A bot's pull request (`delivery.automated`) | with `runs: after-approval`, the `ci` check red in seconds until someone with write access approves its head; the approval re-runs that same check (`ci-approval.yml`) with the CI of its entry (`full`: the one its base calls for, or `minimal`), and a later push turns it red again ([automated pull requests](#automated-pull-requests)) |
| Any pull request, drafts included, at each event that changes its base, labels or head | the [candidate guard](./delivery.md#a-pull-request-left-on-main) (`candidate-guard.yml`), not CI: one short job, green unless the pull request targets `main` and is neither the candidate, a hotfix nor Dependabot's |
| A merge into a candidate | nothing |
| Every day (the `schedule` of `upstream.yml`), or by hand (`workflow_dispatch`) | the [upstream check](#upstream-tools) of each new release of Orca, Herdr, claude and opencode |

`ci.yml`'s `ci` is one job, so each run is billed once; a push to `main` adds the
`sandbox-tests` job ([the GitHub sandbox](#the-github-sandbox)). The `ci` job is skipped on a draft, and
`ready_for_review` starts it when the draft leaves draft. The tests run on every run but
a push whose tree is [already proved](#a-tree-already-proved): `pnpm ci:local` runs them
on the author's machine, and a failure that shows only on the CI's Linux runner (a test
that depends on timing, a path, a tool) would otherwise reach the candidate first. The
scaffold level is the exception (`packages/create`: a project generated and committed
with git, the package packed with npm, and the smoke that installs, lints and typechecks
a generated project). It is slow and depends on the machine (a git process the scaffold
leaves behind, a loaded laptop), so a red there says little about a change elsewhere: on
a pull request into a candidate it runs only when the change touches `packages/create`,
and the full CI runs it always, when the base is the default branch or the event is a
push. A scaffold failure that a pull request does not see is caught on the candidate,
and fixed forward there. The candidate automation (`candidate.yml`) is not CI: it runs
on its own three `pull_request` events, drafts included, and on a push to the default
branch, to bring the open candidate up to date with it
([delivery](./delivery.md#the-candidate-automation)).

## A tree already proved

`main` takes rebase merges only ([delivery](./delivery.md#the-candidate)), so a pull
request that was up to date with `main` lands as new commits whose tree is
byte-identical to its head's: the full CI of the push would test, file for file, what
the pull request's full CI already tested. A run that repeats it costs the minutes of a
full CI at every merge into `main`, which a private project generated from a template
pays for, and holds back whatever waits for the push's green, a deploy first of all.
The push run therefore asks `lntt ci proved` right after the install: on *proved* it
skips the checks and ends green, with a notice that names the run that proved the tree;
on anything else it runs the whole job. The command reads the GitHub API and answers
*proved* only when every condition holds:

- **The same tree.** The pushed commit's tree equals the tree of the head of the one
  pull request merged into `main` that the commit belongs to (`commits/<sha>/pulls`).
- **The tree that was tested.** A pull request run tests the merge ref, not the head;
  the two have the same tree when `main` was an ancestor of the head. `main` moves only
  forward, so the condition is that the commit `main` pointed at before the push
  (`github.event.before`) is an ancestor of the head.
- **A full green.** A completed pull request run of `ci.yml` on that head has the `ci`
  job green and its `Full CI` step green. That step runs last and only at the full
  level (the pull request's base is `main`): a run at the minimal level, a skipped or
  red job, a run still in progress or a push run proves nothing.

Every other outcome is the full run, never a green: a different tree, a push no pull
request explains (the release bump, a direct commit), two pull requests for one commit,
a missing run, an API error. The step prints which condition failed. A pull request
that was not up to date with `main` gets the full run with no exception.

On *proved*, the step sets `PROVED=true` in the job's environment, and the later steps
do not run ([writing a workflow](#writing-a-workflow)). `ci:local` has no push to
prove: the step tests `GITHUB_ACTIONS`, and `PROVED` is never set in a local run, so it
runs the whole job.

The proof covers what lives in the tree: the code, the lockfile, the workflow and its
pinned actions. It does not cover what lies outside it (the runner image, the
registry, the clock); a run on the same tree minutes later tests those again only by
chance, and a red there is the runner's, not the change's. Jobs that exist only on a
push (a publish, a deploy) always run.

## The checkout

`repos/` holds repositories vendored for agents to read, marked `linguist-vendored` in
`.gitattributes` ([review agents](../adr/review-agents.md)): no job builds, tests or checks them.
The checkouts of `ci.yml`'s `ci` job, `candidate.yml` and `release.yml`, which take the whole
history, leave the folder out with a sparse checkout and fetch no blob until a command reads it
(`filter: blob:none`; the repository is public, so a later read fetches it with no credential:
`candidate.yml`'s clone keeps none, and on a private repository its later reads would fail).
The sparse checkout takes patterns (`/*`, `!/repos/`), not cones: a cone names the folders it
keeps, and a folder added at the top would stay out of CI until someone listed it. The other
checkouts (`ci.yml`'s `sandbox-tests`, `upstream.yml`) take one commit and read nothing under
`repos/`: the folder costs them its download only. `ci:local` runs on the working tree, which has
the folder.

## The GitHub sandbox

A test is named by what it needs ([the tests table](../adr/lntt-architecture.md#tests)). The
adapters' `*.test.ts` run against services CI starts on its own (a temp dir, processes, git),
read no secret, and run wherever `pnpm test` does: the `ci` job of a ready pull request and of a push to `main` (unless its tree is already proved), and `pnpm ci:local`.
The `*.sandbox.ts` of [the `sandbox` level](../adr/lntt-architecture.md#tests)
(`packages/lntt/src/**/*.sandbox.ts`) write to GitHub, so they run on
a sandbox: the organization `lunette-sandbox`, its Project `lunette-sandbox/1` and its
repository `lunette-sandbox/board-sandbox`. The `sandbox-tests` job of `ci.yml` names it on
every push to `main`, with the token `LNTT_SANDBOX_TOKEN`, a fine-grained token of
`lunette-sandbox` alone, kept as a secret of the GitHub environment `lntt-sandbox`.

- **Never on a pull request.** The environment lets only `main` use its secrets, so no
  code of a pull request reads the token, a bot's or one that edits `ci.yml` included: a
  regression of the GitHub adapter shows on the push after the merge.
- **Every test passes, none skipped.** The job fails when a test skips (a variable lost,
  the token without admin, no open issue at Todo on the Project): a skip there is
  coverage lost without a red.
- **One run at a time.** Runs share the sandbox, and each one undoes its own writes: the
  job's `concurrency` group `lntt-sandbox` never cancels the run that is writing, and keeps
  one waiting, the newest push's: a push that comes before the waiting one ran replaces it.
- **Outside the proof.** The job is not part of the `Full CI` marker nor of
  [`lntt ci proved`](#a-tree-already-proved): the sandbox is not in the tree, so a tree
  already proved says nothing about it, and the job runs on every push to `main`.
- **Locally**, `ci.local.cloudOnly` names it; the same tests run from a terminal with
  `LNTT_SANDBOX_PROJECT`, `LNTT_SANDBOX_REPO`, `LNTT_SANDBOX_ADMIN` and a `gh` login on the
  sandbox (the header of `packages/lntt/src/board/adapters/github.sandbox.ts`). The group does
  not reach a terminal: run them when no push to `main` is running the job.

## When to run it

- **Before a push leaves the machine for review**: `pnpm ci:local` green on the head
  about to be pushed. It refuses uncommitted changes, so the run is about that head.
  Its default base is the one every `lntt` command resolves
  ([worktree tooling](../adr/worktree-tooling.md#decision)): for a branch on the open
  candidate, the candidate, so it runs the minimal CI; for the candidate's own head and
  a branch off `origin/main`, `main`, so it runs the full CI. `--base <branch>` names
  another one, and `--list` shows the base and what runs (the test step's choice,
  scaffold level or not, is made when it runs, from the diff against the base).
- **On the candidate, before it is marked ready** ([delivery](./delivery.md#the-candidate)).
- **`pnpm ci:local --list`** before changing a workflow: it shows, per job, what the
  cloud runs and what the local run does instead.
- **`--strict`** when the run must prove the whole of every job: anything the cloud
  runs and the local run did not (an undeclared secret, a condition only the cloud can
  evaluate) fails it.

A red run is fixed before the push, like a red CI.

## Parallel worktrees

Runs from parallel worktrees queue on the ci:local lock: by default one at a time on
the machine, whoever started them, a coordinator's children and a run started by hand
alike. A project that queues only its own runs sets `ci.local.lock`
([`lntt ci`](../../packages/lntt/README.md#parallel-runs-and-timeouts)).
`--no-lock` is the one exception, for a run that must not wait. A run stops at the
lock's maximum hold time, and a step stops at `ci.local.timeoutMinutes`
([`lntt ci`](../../packages/lntt/README.md#parallel-runs-and-timeouts)). A step
that outlasts its timeout fails with the machine's load printed next to it. A timeout
red with a high load, or with the load unavailable, is rerun once the machine is idle,
and the pull request waits for that green: a red run is never explained away in its
body.

## Secrets

No real secret runs locally, and ci:local never reads one from a password manager.

- **Jobs that need the cloud** (publishing, a release, a deploy gate, a hosted
  service) are named in `ci.local.cloudOnly` with the reason, and the report shows
  them as cloud only.
- **Canary values**, which a step only needs to be present, are declared in
  `ci.local.fake`. The file is tracked: never a real value.
- **Any other secret** a step reads makes that step not run, and the report names it.
  The run stays green; `--strict` fails it.
- **On CircleCI** a job with a `context` is not run unless it is cloud-only, since a
  context holds secrets. Project environment variables are not detected: a step that
  reads one runs without it, and fails or passes on its own. A job that needs them is
  declared cloud-only.

## Writing a workflow

- **A new action is a decision.** An action ci:local does not know fails the run until
  it is mapped in `ci.local.actions` (a local command, or a skip with its reason) or
  its job is declared cloud-only.
- **Steps that only make sense on a cloud runner** (installing system packages, `sudo`)
  test `GITHUB_ACTIONS` or `CIRCLECI`: ci:local sets `CI=true` and neither of those.
- **Steps run with no controlling terminal**, as on a CI runner: a step that prompts on
  `/dev/tty` fails ([`lntt ci`](../../packages/lntt/README.md#parallel-runs-and-timeouts)).
- **A step after the proof in `ci.yml`** reads `env.PROVED != 'true'` in its condition
  ([a tree already proved](#a-tree-already-proved)). A step added without it runs on a
  proved tree too: it costs time, never a false green. The `Full CI` step stays last
  and keeps its name, which `lntt ci proved --step` reads.
- A job's `services:` are not started locally: tests that need a database start their
  own (Testcontainers).

## CircleCI needs the network

On a CircleCI project, `ci:local` expands the configuration with `circleci config
process`, which sends it to CircleCI's server: it needs the network, also for a dynamic
configuration's continuation. Public orbs need no login; a private orb needs a valid
one. A stored login that has expired or was revoked makes the CLI stop with "The API
token was rejected by CircleCI", and `lntt` reports that the stored login is not valid:
`circleci auth logout` (the anonymous call works for public orbs) or log in again. The
CLI runs from the repository root, where a `mise.toml` pins its version.

## Container mode

`pnpm ci:local --container` runs each job whole in `act` (GitHub Actions) or
`circleci local execute` (CircleCI) instead of on the host. It is optional, and the
default stays native: it needs Docker and gigabytes of images, and its runner images
are not the cloud's. A timeout or an interrupt stops the executor, not the containers
it started ([`lntt ci`](../../packages/lntt/README.md#parallel-runs-and-timeouts)).

Known to work, on macOS with Docker Desktop: a one-step job in each executor, with a
fake secret. A full job needs a runner image that has what its steps call (`git` for
`pnpm test` here), which the slim images lack. **Unproven:** a full job green in either
executor, the larger `act` images, a job with services, a dynamic CircleCI
configuration.

## Automated pull requests

The pull requests a bot opens are `delivery.automated` in
[`.agents/config.jsonc`](../../.agents/config.jsonc): one entry per bot, with its login
as the pull request event names it (`dependabot[bot]`), the prefix of its branches,
when its CI runs (`runs`) and which CI (`ci`). A pull request matches an entry by its
author and its branch, both. The author is compared by the bot's slug, so `app/dependabot`
(gh's name) and `dependabot[bot]` are the same entry. The workflows also want the
event's login to end in `[bot]`, so a person whose login is the slug is not the bot;
`lntt ci candidate` reads authors from gh, which can give the bare slug, and compares
the slug only. These pull requests stay on `main` and merge as hotfixes, when a person decides
([delivery](./delivery.md#the-candidate)): the candidate automation leaves them there,
the candidate guard lets them through, the branch check exempts their branches.

- **The workflows read the entries without lntt.** The first step of the `ci` job runs
  before checkout and install, where lntt cannot: `lntt sync` writes the entries,
  minified, into every workflow line that ends with `# lntt sync: delivery.automated`
  (`ci.yml`, `ci-approval.yml`, `candidate.yml`), and `lntt check workflows` (part of
  `lntt check`, which the CI and `ci:local` run) fails on a line that differs from the
  configuration. No workflow names a bot.
- **`runs: after-approval`: the CI runs once someone with write access approves.** A
  bot rebases its pull requests often, and each rebase would start a full CI on a head
  nobody merges. The first step of the `ci` job reads the pull request's reviews: with
  no approval of the head commit by someone with write access it fails with "Approve
  this pull request's head commit to run the CI before merging", red, never skipped,
  since a skipped job counts as passed. Each reviewer's latest approval, request for
  changes or dismissed review of the head counts, as on GitHub; a comment changes
  nothing. The repository is public, so anyone can submit a review: an approval counts
  when the reviewer's permission on the repository is `write` or `admin`, as `GET
  repos/{repo}/collaborators/{user}/permission` answers it in `permission`, where
  GitHub reports the maintain role as `write` and triage as `read`. Both workflows'
  tokens read that endpoint, `ci.yml`'s read-only one included (a run of each token's
  permissions on a throwaway branch, 2026-11-05, #233). The review's
  `author_association` does not decide: it says `CONTRIBUTOR` for a member whose
  membership of the organization is private, GitHub's default, to everyone but that
  member, and in the review's event as well: the approval of #278 started no re-run
  under a condition on it (2026-11-05). `runs: always` runs the CI on every push, as
  for a person's pull request.
- **A review re-runs the same run.** An approval, a request for changes or a dismissed
  review of such a pull request starts `ci-approval.yml`; when the reviewer has write
  access, as above, it re-runs the newest `ci` run of the head (waiting for it when it
  is still going). The re-run reads the reviews again: after an approval the same `ci`
  check runs the whole job on the pull request's merge ref, after a request for
  changes or a dismissal it is red again. A new push (a rebase) starts a run of its
  own, red until the head is approved. A comment, or a review by anyone without write
  access, re-runs nothing. The head has one `ci` check at every moment: a review
  starts no run of `ci.yml`, and the `ci-approval.yml` job is named `rerun`.
- **`ci: minimal`** runs the minimal CI, the one of a pull request into a candidate,
  even into `main`, without the `Full CI` marker: such a pull request never proves a
  tree, and the push of its merge to `main` runs the full CI. `ci: full` runs the CI
  its base calls for.
- **A required `ci`.** The ruleset of `main` requires the `ci` check
  ([delivery](./delivery.md#a-pull-request-left-on-main)), and the one check of a
  bot's head is the one it reads: green only after the approval's re-run. A second
  `ci` run beside a red one would not do: on a pull request whose required `ci` is
  red, a later `ci` run of another event, green or skipped, leaves the merge blocked
  (on throwaway branches under the same rule, 2026-11-03, #233).
- **The approval runs the bot's code** (a bump's dependencies: install, lint, tests,
  the scaffold smoke) on the repository's runner, in a re-run of the bot's own run,
  which keeps that run's privileges: for Dependabot, a read-only `GITHUB_TOKEN` and no
  secrets (GitHub's documentation of Dependabot on Actions). `ci.yml` reads no secret
  on a pull request (the sandbox's token only on a push to `main`, [the GitHub sandbox](#the-github-sandbox))
  and its `GITHUB_TOKEN` asks only to read (the contents, the pull requests and reviews, and the runs
  `lntt ci proved` reads on a push). `ci-approval.yml` is the reviewer's run, with
  `actions: write` to start the re-run, and runs nothing of the pull request.
  Approving is the review of the bump.
- **ci:local does not simulate a review**: it runs the pull request or the push. The
  approval's re-run is the cloud's.
- A bot's pull request moved onto a candidate keeps the gate, and its approval runs
  the minimal CI, as for any pull request into a candidate.

## Upstream tools

lntt drives tools it does not own, and its own tests run against fakes of them.
`upstream.yml` reads the latest release of each one every day and checks lntt against
each version it has not checked yet, in a job of its own on a throwaway runner:
`scripts/upstream-install.sh` installs it, and `pnpm --filter @lntt/lntt test:upstream`
runs `packages/lntt/test/upstream-<tool>.test.ts` with `UPSTREAM_SMOKE=<tool>` (the tests
skip without it). The script installs system packages and refuses a release asset whose
sha256 GitHub does not record, so it runs only on a throwaway machine: a GitHub runner,
or a container to try a change to it.

| Tool | Where its version comes from | What the test checks |
|---|---|---|
| Orca | GitHub Releases of `stablyai/orca` (the `.deb`) | the flags lntt passes, against `orca agent-context --json`; on a headless `orca serve`, the Orca adapter as `lntt worktree start` runs it, with the real `claude` not logged in (path, handle, model, effort, brief) and with opencode's shell launch, and the review's subagents through Orca's hook script |
| Herdr | GitHub Releases of `herdrdev/herdr` | the flags, against each subcommand's `--help`; on a headless `herdr server`, the Herdr adapter as `lntt worktree start` runs it, through `agent start` and through the shell command Herdr detects |
| claude | npm `@anthropic-ai/claude-code` | the flags, against `claude --help`; a one-line call on `haiku` whose JSON lntt parses, authenticated by Workload Identity Federation: the repository variables `ANTHROPIC_FEDERATION_RULE_ID`, `ANTHROPIC_ORGANIZATION_ID`, `ANTHROPIC_SERVICE_ACCOUNT_ID` and `ANTHROPIC_WORKSPACE_ID` and the job's GitHub OIDC token, with no stored key; without the variables, that call is skipped with a notice; when claude answers with an error reply for an exhausted credit balance (`Credit balance is too low`) or a 429, that call is skipped (`t.skip`) with its message |
| opencode | Homebrew's `opencode` formula | the flags, against `opencode run --help` and `opencode --help`; a one-line call on a free model whose JSON lntt parses; when the model answers with a usage limit (an error event of type `provider.free-limit`, or status 429), that call is skipped (`t.skip`) with the provider's message |

A version counts as checked once its cache entry `upstream-<tool>-<version>` exists, which
the job saves green or red, unless the issue of a red could not be opened or the check
was inconclusive (below): that version is checked again the next day. GitHub evicts an entry left unused (its cache retention);
the version is then checked again, and its issue, if any, stops a second one.
A check that proved nothing about its version is not recorded either: a test that meets a
provider's usage limit (the opencode call on a free model, the claude call on an organization without credit) skips with its message and
writes it to the file `UPSTREAM_INCONCLUSIVE` names, the job leaves a notice, and no entry
is saved, so a later run tries the version again. The skip opens no issue; the flags test
still runs, and a real break in it still opens one (the issue then stops a second, as
below). Every save of the job carries that guard, the one on the version read as well as the
one on the version installed (they differ when opencode's Homebrew formula moved on since
the versions job). A pull request cannot run the check for real (it needs a new tool
release and a provider at its limit), so `upstream-helpers.test.ts` reads `upstream.yml`
and fails when a save lacks the guard. `workflow_dispatch` takes
one tool and `force`, to check a version again; it is run from `main`, whose cache the
scheduled runs use.

A red is reported by `scripts/upstream-issue.mts`, in this order:

1. An issue named `<tool> <version> breaks lntt`, open or closed, already exists: nothing
   is opened, so one tool and version opens at most one issue.
2. An open issue reports the same failure of the tool, the same failing tests (by name)
   or, with no test failing, the same step: the version, the run and the end of the log
   go there as a comment, once per version, and no issue is opened. The failure is read
   from a marker line at the end of the issue's body (`<!-- upstream-failure: … -->`),
   which the script writes: an issue retitled or rewritten by hand keeps it to go on
   collecting its reds.
3. Otherwise the issue `<tool> <version> breaks lntt` is opened with the failing step,
   the failing tests, the run and the end of the log, with the type Bug of
   `board.issueTypes`, added to the Project of `board.github.project` and set to the
   status role `initial` of `board.fields.status`. Priority stays empty: whoever triages
   it sets it, as for any bug ([board](./board.md)).

The issue is written with the job's `GITHUB_TOKEN`; the Project with a token of the
candidate app ([delivery](./delivery.md#the-candidate-automation)) asked only on a
red, with the Projects permission alone. The Project's own auto-add
([board](./board.md)) does not pick up an issue opened by `GITHUB_TOKEN`, so the
script adds it. Without that token, or when GitHub refuses it, the issue is opened off
the board and the run leaves a notice saying so: it is put on the board with the
`github-board` skill; a failure after the issue is added leaves it on the board with
its status unset, and a notice saying so. When `board.issueTypes` names no Bug, or
GitHub refuses the type (a validation error), the issue is opened with no type, with a
notice; when that second create fails too, the run fails with its error, no issue is
opened and the board is not touched. A red of `pnpm install` opens no issue,
since the script needs the install, and saves no entry: the version is checked again
the next day.

Whoever takes the issue reads the log, then fixes
lntt's adapter (`packages/lntt/src/worktree/hosts.ts`, `headless.ts`, `review/orca.ts`) or
records the tool's change in the decision that relies on it
([worktree tooling](../adr/worktree-tooling.md), [review agents](../adr/review-agents.md)).
When Homebrew installs another opencode than the one the versions job read, the job
checks the one installed, under its own version, and saves an entry for both. A red that is the
runner's (a download that failed) closes the issue and runs the
workflow again with that tool and `force`, which checks the tool's latest version; that
run opens no second issue, so its outcome is read in the run. A job that outlasts its
timeout opens no issue and saves no entry: the version is checked again the next day, and
its red runs are the signal.

## Discarded directions

- **The full CI on every push to `main`, whatever its tree.** A push that merges a
  pull request up to date with `main` lands a tree a full CI has just proved green: the
  rerun spends a full CI's minutes and delays the deploy, can find only what lies
  outside the tree, and its red holds the gate closed for a runner's fault.
- **No CI on a push to `main`.** A direct commit (the release bump) and a pull request
  not up to date with `main` would land a tree nobody tested.
- **Comparing commit SHAs instead of trees.** A rebase merge rewrites every commit, so
  the SHA never matches and nothing is ever proved.
- **Running only the packages a different tree affects.** The gate's green would rest
  on the dependency graph being right, a second judgement, and the full run is the
  fallback a fail-safe proof needs anyway.
- **The proof as shell inside `ci.yml`.** API calls and their error paths, untested,
  where a slip turns "not proved" into a green; one command, tested on its own, answers
  once and fails to the full run.
- **A `proof` job that the `ci` job `needs`.** A `ci` job skipped on a proved tree
  shows as skipped, which reads like "nobody verified"; ci:local cannot read another
  job's outputs and would block the job; and the extra job is billed on every push,
  rounded up to the minute like any job.
- **The level read from the check's name** (`ci` and `ci (full)`). It renames a check
  people and rules refer to; a step that runs only at the full level marks the level
  without touching the name.
- **One workflow per upstream tool.** The install, the issue and the cache steps would be
  written four times; a matrix job per tool keeps each tool's log, red and issue apart.
- **The checked versions in a file of the repository.** The workflow would push to
  `main` every day, and a person's commit would race it; a cache entry costs nothing to
  write and is lost only to a check run again.
- **A script that restates the CI's commands** (wai's `scripts/ci-local.sh`), or job
  steps moved into scripts both sides call (pelion). The first drifts as soon as a
  step changes in the YAML; the second still lets the two environments drift, and a
  step added to the YAML outside the scripts is missed.
- **A check that compares the cloud's plan with a local list.** Reading the
  configuration and running it removes the list to compare with.
- **Container mode as the default.** Gigabytes of images, a different runner than the
  cloud's, and none of the machine's caches, for a run whose job is to answer quickly.
- **Real secrets from 1Password (or another manager) in local runs.** A local run would
  then reach the services the secrets open, and a check that passes only with a real
  secret belongs to the cloud, where the secret lives.
- **A pre-push hook running ci:local.** Too slow for the push it guards, skipped with
  `--no-verify`, and it would block the pushes that save work in progress.
- **`concurrency: cancel-in-progress` as the saving.** It cancels only runs still in
  progress, and review rounds are minutes apart; the saving comes from not pushing
  drafts.
- **The full CI on every pull request into the candidate.** The candidate runs the
  scaffold smoke on the whole batch; on each pull request it would install a generated
  project twice for the same check.
- **A lock held by the orchestration layer** (the coordinator's brief). It misses the
  runs started by hand, and the load it guards against crosses projects, which no
  project's coordinator sees.
- **A retry of a failed step inside ci:local**, even for a known infrastructure flake.
  A gate's green must mean the commit passed; a flaky test is the test runner's to
  report.
- **No tests on a pull request into the candidate.** They would run only on the
  author's machine, which is not the CI's: a test that depends on timing can pass there
  and fail on the Linux runner, and the candidate would be the first to see it.
- **The scaffold level on every pull request into the candidate.** On a loaded machine
  it fails for reasons outside the change (a git process the scaffold leaves behind),
  and `ci:local` runs the same step: one such red blocks every pull request at once,
  most of which do not touch `packages/create`.
- **A `run-ci` label that starts the CI on a bot's pull request.** A `labeled`
  trigger cannot filter by the label's name, so every label on every pull request
  starts a run whose job is skipped; that skipped run is a `pull_request` run too, so it
  takes the place of the red `ci (pull_request)` entry and can hide it.
- **Moving each bot's pull request onto the candidate by hand.** One command per
  pull request, on a bot that opens them in waves and rebases them on its own; the
  command stays available for the one that belongs in a batch.
- **A merge queue (`merge_group`).** It runs the CI on what would be merged, but it
  puts every pull request through the queue, not only the bots'.
- **A concurrency group on `ci.yml`'s `ci` job.** A group per pull request would cancel or queue
  a run behind the re-run of the one before; the unapproved run of a bot's pull request
  ends in seconds anyway.
- **Bot names in the workflows.** A second bot would mean editing every condition that
  names the first; the configuration holds the list and lntt sync carries it.
- **Reading `delivery.automated` with lntt in the gate.** lntt parses the JSONC
  configuration with its dependencies, so the gate would install before deciding: half
  a minute on every bot push, where the unapproved run takes seconds.
- **An approval run of its own** (`pull_request_review` in `ci.yml`). The approval's
  green `ci` stands beside the red one of the push, and a required `ci` stays blocked
  by the red one (#233).
- **The sandbox tests on a pull request.** They would need the token in a pull request's
  run: any code of the pull request, a bot's or one that edits `ci.yml`, would read it. They
  run on `main` alone, and a regression shows on the push after the merge.
