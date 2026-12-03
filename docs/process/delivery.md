# Delivery: how a change reaches `main` and npm

A short-lived branch per change and one pull request each. Pull requests reach
`main` together, through a **candidate**: a branch that collects them, checked once
by the full CI and merged into `main` in one go. The candidate's prefix, its base and
the hotfix markers are `delivery.candidate` in
[`.agents/config.jsonc`](../../.agents/config.jsonc). Every merge, into the candidate or
into `main`, has a person's go: an agent never merges on its own.

## Branch names

`<type>/<issue>/<slug>`, or `<type>/no-issue/<slug>` for work without an issue:
`feat/77/worktree-branch-names`, `docs/no-issue/version-numbering`. The types are
`delivery.branches.types`, plus the hotfix prefix; the slug is one to four lower-case
words joined by `-`. The base, the candidates and the bots' branches
(`delivery.automated`) are exempt.

The rules live in `lntt branch`, so the tool that creates a branch does not decide its
name:

- `lntt branch name --issue <n>` prints the name for an issue: the type from its issue
  type or labels, a slug from its title.
- A new Orca worktree renames its branch in setup (`orca.yaml`, `lntt branch rename`):
  Orca's `<user>/<name>` becomes the convention, read from the name or from the issue
  linked to the worktree. Orca keeps the worktree, its issue and its terminals on the
  renamed branch.
- `lntt branch check` stops a branch outside the convention before push (lefthook) and
  on the pull request (CI), with the name it should have.

Starting work on an issue in its own worktree, with an agent in it, is one command:
`lntt worktree start --issue <n>`, on Orca, Herdr or plain git
([`packages/lntt`](../../packages/lntt/README.md#starting-work-on-an-issue)). The agent
stops at the draft pull request.

## One pull request

1. **Draft.** A pull request opens as a draft. A draft runs no CI in the cloud
   ([CI](./ci.md)), only the [candidate guard](#a-pull-request-left-on-main); a pull request opened ready into `main` runs the full CI once on
   its `opened` event, before the automation moves it onto the candidate.
2. **Review on the machine.** The review runs on the local branch with `lntt review`
   (the `review` skill), and fixes are local commits, each inside a round the branch may
   still take: past `delivery.review.maxRounds`, only once the person grants one. Reviewers start with no context
   of the conversation that wrote the change, each lens on the agents and models of
   `delivery.review`; verifiers try to refute every blocker and warning; later rounds
   read only the new commits, with the findings the branch already closed. The branch
   reaches GitHub when a round is clean: nothing left at a blocking severity, warnings
   included only in the first `delivery.review.warningRounds` rounds, after which the
   warnings left go in the pull request as open items. Every push is a full run. A
   branch takes at most `delivery.review.maxRounds` rounds; at the limit the person
   decides on what is still open: the pull request as it is, more rounds for that
   branch, or an issue
   ([review agents](../adr/review-agents.md)). The tests run once per pull request, in
   `pnpm ci:local` (below) and in the CI, never in a round
   ([test checks](../adr/test-checks.md#decision)).
3. **`pnpm ci:local` green** on the head about to be published, then one push, then
   `lntt check body` clean on the body, then `gh pr ready`. A red `ci:local` goes back
   into the review.
4. **On the candidate.** When the pull request is opened or marked ready, the candidate
   automation moves it onto the open candidate, creating one when none is open, and
   leaves a comment saying where it went. Marking it ready starts the minimal CI.
5. **Squash into the candidate**, with the review closed, `ci:local` and the minimal
   CI green, and the person's go. The squash message keeps the pull request's
   `Closes #N` lines. Whoever squashes appends to the candidate's retrospective comment
   what the squash cost beyond the pull request's own block (a rebase, a CI run again, a
   step done by hand), or nothing ([the candidate](#the-candidate)).

**Merge methods are enforced** by repository rulesets: candidate branches
(`refs/heads/candidate/*`) take squash merges only, `main` takes rebase merges only, and
both take changes through pull requests only, with no required approval. `main`'s
ruleset also requires the `ci` and `candidate guard` checks
([a pull request left on `main`](#a-pull-request-left-on-main)). The
repository admin role bypasses both: the release bump is a direct commit on `main`. The
candidate app bypasses the candidates ruleset, and updates the open candidate when
`main` moves ([the candidate](#the-candidate)): with no pull request open into it, it
rewrites the candidate (a rebase on `main`, a force push with a lease); with pull
requests open into it, it merges `main` in, no rewrite. An admin updates a candidate by
hand only after the app stops on a conflict or a refused push.

## The pull request body

The body starts from [`.github/pull_request_template.md`](../../.github/pull_request_template.md)
and is written in `delivery.pullRequest.language`:

- **`Closes #N`** for the issue it completes, `Part of #N` for one piece of it.
- **Why** and **What changes**: what a reviewer cannot see in the diff.
- **Definition of done**: the issue's entries, each checked, or left open with the
  reason.
- **Review**: the rounds of `lntt review`, what each found and how it ended, and the
  findings left open.
- **Pre-existing findings**: what `lntt review` lists as pre-existing, on lines the
  change did not touch, each with its id, `path:line` and sentence. They do not block;
  at the squash the person decides, one by one, whether each becomes an issue.
- **Checks**: `pnpm ci:local` on the commit pushed, with its outcome.
- **The retrospective block**: the labels of `delivery.pullRequest.retrospective`
  between `<!-- retro:start -->` and `<!-- retro:end -->`, each with a value or the
  configured `none`. The `retrospective` skill fills it from the branch's `Retro:`
  trailers and what the agents reported. A squash collapses the commits; the body
  survives it, so it is what the harvest reads. `lntt check body` reports a block
  missing or a label left empty: the author runs it before `gh pr ready`, and CI shows
  each problem as a warning on the pull request. `lntt check` keeps the template's
  block equal to the configuration's.

## The retrospective

**A harvest runs when a release's last candidate merges into `main`**, and when a theme
run by a coordinator ends, on the pull requests of that theme. The `retrospective`
skill reads the blocks of the window's merged pull requests (bodies and comments; a
candidate's block is its retrospective comment), clusters them,
checks the proposals of the previous retrospectives and proposes one mechanism per
cluster. The person reads the draft before it is published.

It is published where `cycle.retrospective.target` says. Each proposal the person
adopts becomes an issue of its own (the `github-board` skill), citing the retrospective and
its cluster, so the board holds only the work a retrospective adopts.

Friction that comes from a repository other than the project's own is marked with it at
the start of its item, `[upstream:<owner/name>]`: the label's own value
(`- **Friction:** [upstream:<owner/name>] …`), or an item on a line below the label
(`  - [upstream:<owner/name>] …`). Lunette itself (`lntt`, a shared skill, the
scaffolder, a template) is `cycle.retrospective.upstream.repository`; a library the
project uses is its own repository. At the end of a harvest or of a theme, the harvest
lists the marked items apart, by repository, and the operator decides how to report
them: no tool sends them. When the upstream is the project's own repository, as in the
repository that publishes Lunette, the harvest handles those items here, as proposals.
A report is an issue of that repository, not a retrospective: it asks for work there,
as an adopted proposal does here.

## The candidate

The candidate is `<prefix><N>`, with N incremental. The automation creates it when a
pull request needs it: a branch from `main` with an empty commit (GitHub opens no pull
request between identical branches) and a draft pull request into `main`. No
candidate exists on a day without pull requests.

- **Its body is the release list.** At every squash into it, the automation rebuilds
  two lists in the candidate's body from every pull request merged into it, in merge
  order: one line per pull request, and one `Closes` line per issue they close. A line
  written by hand that no pull request accounts for stays. Each open issue gets one
  comment saying that the candidate's merge will close it.
- **Its retrospective is a comment.** The automation opens every candidate with a
  comment holding the empty retrospective block (`lntt pr block`), writes it on an open
  candidate that lacks it before moving a pull request onto it, and never rewrites it.
  A failure to write it is a warning in the run, and the pull request moves anyway:
  `lntt retro add` writes the comment when it finds none, and the ready step's
  `lntt check body` fails on a candidate without it.
  The friction of the batch, which belongs to no single pull request (a review
  that does not converge, a full CI that fails, an app missing a permission, a step
  worked around by hand), goes into it one sentence at a time, when it is met:
  `lntt retro add --label <label> "<one sentence>"` appends under that label of the
  open candidate's comment. The orchestrator, a coordinator, whoever squashes: each
  writes what it met then, not from memory when the batch is complete. The comment is
  rewritten whole at each append, so `lntt retro add` reads the comments again after
  each write and appends again when another append ran at the same moment; when two
  comments were created at once, the first is the retrospective one and gets the item.
  An item under a label that holds `none` replaces it. A theme with no candidate writes
  on its last pull request (`--pr <n>`). Before the candidate is marked ready every
  label holds a value or the configured `none`.
- **Into `main`**, once a day or when the batch is worth it: `pnpm ci:local` on the
  candidate's head (a detached checkout, `git switch --detach origin/candidate/<N>`
  after `git fetch origin`: no local branch named after the candidate) and `lntt check body --pr <candidate>` clean (on a candidate it
  reads the retrospective comment); with both green, the candidate pull request is marked ready and the
  full CI runs once on the whole batch; with the full CI green and the person's go,
  it merges with a **rebase**, so `main` gets one commit per pull request and one push.
  A candidate that holds merge commits of `main` lands the same way: the rebase merge
  drops them, and `main` gets the candidate's own commits, linear, with the same tree
  (tried on throwaway branches in #247).
  Squashes into the candidate happen before it is marked ready: a push to a ready
  candidate starts the full CI again.
- **The board follows.** An open issue that a pull request squashed into the candidate
  closes moves to the Status `delivery.candidate.status.inRelease`: merged into the open
  candidate, waiting for the candidate's merge. The automation moves it in the same run
  that rebuilds the lists; on the candidate's merge every issue of the `Closes` lines
  moves to `delivery.candidate.status.done`, an issue closed by hand in between
  included. One status
  serves overlapping candidates: the issue's comment says which candidate holds it. A
  hotfix merges into `main` and closes its issue at once, so it never has the status.
  The status is an option of the Project's Status field that the Project's owner adds
  (the `github-board` skill, `references/github-project.md`, "Changing a field's options"); the automation never creates or
  renames one. A Project without it, an issue on no Project, or an app without the
  Projects permission leave the board as it is, and the run says so in a `::notice`; a
  refusal on one of an issue's Projects after another was written leaves it moved on
  the first. A status name that is not an option of the Project (a mistyped
  `delivery.candidate.status`, or the option not added yet) gets the same notice, which
  lists the options the Project has.
- **The merge unblocks.** On the candidate's merge, after its issues close, the
  automation reads the open issues blocked by them. Each one at the first status that
  meets the criteria of [Ready](./board.md#status) moves there, and one comment on the
  candidate's pull request says what moved, with the blocker and the pull request that
  closed it, and what is missing for those left at the first status. An issue already at
  Ready is listed there and one further along is left alone. What one read does not hold is
  a notice or a missing line, never a move; when the pull requests merged into the candidate
  cannot be read, the comment credits the candidate's own. It needs `board.blockedBy`, and it writes with the same
  Projects token; the same refusals are notices. Issues a hotfix unblocks wait for
  `lntt board ready`.
- **Issues close on the candidate's merge.** GitHub ignores closing keywords in a pull
  request that targets a branch other than the default, and keywords the automation
  writes into the candidate's body link nothing. On the candidate's merge the
  automation closes, as completed, the open issues of its `Closes` lines. The squash
  messages are the safety net: their `Closes` lines reach `main` with the rebase, and
  GitHub closes issues from commits on the default branch.
- **Pull requests left behind** on a merged candidate move onto the next candidate,
  created for them. That covers both cases: still on the merged branch, or moved onto
  `main` by GitHub when it deletes the branch.
- **A red candidate is fixed forward.** The fix comes in a pull request of its own into
  the candidate, with its CI and its squash, and the candidate's full CI runs again on
  the new head. The candidate may be what a preview or pre-production environment runs:
  no merged commit is taken out of it, and the pull requests already merged keep their
  `Closes`.
- **When `main` moves** (a hotfix, a Dependabot pull request merged on `main`), the
  automation brings the open candidate up to date, the way that suits whoever stands on
  it:
  - **No pull request open into the candidate:** its commits are rebased on `origin/main`
    (the empty opening commit kept) and pushed with a lease on the head it read. Nobody's
    branch descends from the old commits, and the history stays linear.
  - **Pull requests open into the candidate:** `main` is merged into it, a merge commit
    and a plain push, no rewrite. Their branches stay valid and follow with a merge or a
    rebase of the candidate of their own.

  A comment on the candidate says where `main` moved, which path was taken and why, and
  the old and new head; after a merge each pull request open into it gets one too. The
  candidate's CI runs on the new head once it is ready for review; a draft candidate
  gets no cloud CI, so `pnpm ci:local` runs on it again. A conflict, or a push GitHub
  refuses, leaves the candidate as it is, with a comment naming the files in conflict,
  or git's error, and a warning in the run: an admin, as only the ruleset's bypass
  actors push to a candidate directly, checks it out detached (`git switch --detach
  origin/candidate/<N>` after `git fetch origin`), merges `origin/main` into it (or
  rebases it on `origin/main`, with no pull request open into it), resolves, runs
  `pnpm ci:local` and pushes with `git push origin HEAD:candidate/<N>` (with
  `--force-with-lease` after a rebase).
- **Stranded pull requests.** A pull request left on a candidate that is no longer open
  (closed without merging, or a merge whose event the workflow dropped) moves onto the
  open candidate at the automation's next run, whatever event starts it.

**Hotfixes** stay on `main`: a branch named with the hotfix prefix, or the hotfix
label, keeps the pull request on `main`, where it gets the full CI and merges on its
own. A pull request moved by mistake goes back with the label and
`gh pr edit <n> --base main`.

**Pull requests from forks and from bots** stay on `main`. A fork's runs get no
repository secrets, so no app token; a bot's pull request (`delivery.automated`: its
author and branch prefix) is left there by the automation. A maintainer moves one onto
the candidate with `pnpm exec lntt ci candidate --pr <n>`, or merges it on `main` as a
hotfix. A bot's pull request runs the CI its entry names, after the approval of its
head for Dependabot's ([CI](./ci.md#automated-pull-requests)), and merges on `main`:
the guard lets through a pull request from a bot's branch of this repository opened by
that bot. A fork's pull request is red on the guard until it is moved or labelled.

The automation runs from a terminal too: `pnpm exec lntt ci candidate --pr <n>` does
what the workflow would do on that pull request's event (move it, rebuild a
candidate's lists, or close and carry over on a merged candidate) without following
`main`, and `pnpm exec lntt ci candidate --follow` what it does on a push to `main` (the
open candidate follows `main`, with the path and its reason printed). `--dry-run` prints the
writes and the push instead of making them; the fetch, the merge and the rebase still
run in the local clone and a temporary worktree, so it shows the files in conflict or
the head it would push. Without `--dry-run`, `--follow` pushes the candidate from the
operator's clone at once (with a lease, forced, on the rebase path): it runs with
`--dry-run` first. A terminal run moves the board too, with the
login of `gh`, which needs the `project` scope (`gh auth refresh -s project`). A terminal run is outside the workflow's
concurrency group: run one at a time, and not while the workflow is running.

### A pull request left on `main`

GitHub sometimes starts no run at all for an event (in DiscenTech/pelion, on
2026-10-30, a pull request opened as a draft into `main` and marked ready a minute later
got no run of any workflow for forty minutes). A pull request whose `opened` and
`ready_for_review` were dropped stays on `main`, and looks like one meant for it.

- **The signal: the `candidate guard` check** (`.github/workflows/candidate-guard.yml`,
  `lntt ci candidate --guard`). On a pull request into `main` it is green for the
  candidate (the `delivery.candidate.prefix` branch), a hotfix (the hotfix prefix or
  label) and a bot's pull request (`delivery.automated`); any other pull request into
  `main` gets it red,
  with the remedy in the error. A branch name counts only from this repository, where
  pushing a branch takes write access (the event's head and base repositories, or
  `isCrossRepository` from `gh`; a head whose repository is not given counts as a fork): a fork's `candidate/1` or `hotfix/x` is red, and
  the hotfix label, which only triage access puts on, counts from a fork too. On a pull
  request into any other branch it is green at once. A project without
  `delivery.candidate` gets it green with a notice: there is no candidate to be on. It runs on every event that can change the answer (opened, reopened, a push,
  edited, labelled, unlabelled, ready), drafts included, so the automation's move
  (an `edited` event) turns it green, and so does the hotfix label.
- **The remedy:** `pnpm exec lntt ci candidate --pr <n>` moves it onto the open
  candidate, as the automation would have; or, for a pull request meant for `main`,
  the hotfix label. `pnpm exec lntt ci candidate --guard --pr <n>` gives the check's
  answer from a terminal.
- **Required, where the plan has rulesets.** `main`'s ruleset (*main: rebase merge
  only*) requires both `candidate guard` and `ci`, each from GitHub Actions
  (integration id 15368), so a red CI does not merge either:

  ```json
  {
    "type": "required_status_checks",
    "parameters": {
      "strict_required_status_checks_policy": false,
      "do_not_enforce_on_create": false,
      "required_status_checks": [
        { "context": "candidate guard", "integration_id": 15368 },
        { "context": "ci", "integration_id": 15368 }
      ]
    }
  }
  ```

  It is added to the ruleset's `rules` (Settings → Rules → Rulesets, or
  `gh api -X PUT repos/<owner>/<repo>/rulesets/<id>` with the whole `rules` list), once
  `candidate-guard.yml` and `ci-approval.yml` are on `main`: a pull request whose head
  does not hold them yet reports no guard, and an approved bot's pull request without
  them keeps a red `ci` beside the approval's ([CI](./ci.md#automated-pull-requests)). With them, a bot's
  pull request has one `ci` check, which turns green when its head is approved. A required check that never reports blocks the merge, so the guard holds
  when Actions drops every event of the pull request: on a pull request whose required
  check never reported, `gh pr merge --rebase` answers "the base branch policy
  prohibits the merge" and offers `--admin`; on one whose required `ci` is red, a later
  skipped `ci` run (a review's) leaves it blocked (both on a throwaway branch under the
  same rules, 2026-11-03, #233).
- **It catches a mistake, not an author.** The workflow and `lntt` run from the pull
  request's own head, as every `pull_request` run does: a pull request that edits
  `candidate-guard.yml` or `candidate.ts` can turn its own check green. The review
  reads such a change like any other.
- **The admin bypass stays, for an emergency, and is silent outside `gh`.** The
  repository admin role bypasses the ruleset: `gh pr merge` merges a blocked pull
  request only with `--admin`, but an admin's merge through the REST API
  (`PUT /repos/<owner>/<repo>/pulls/<n>/merge`) goes through with nothing asked, and
  so does the web page's bypass box. An agent never merges, so neither path is an
  agent's.
- **Without rulesets, visible only.** Rulesets on a private repository need GitHub Team
  or above (GitHub's plans, as read on 2026-11-02): a private repository on Free answers `gh api repos/<owner>/<repo>/rulesets`
  with 403 ("Upgrade to GitHub Pro or make this repository public"), a public one or a
  private one on Team lists its rulesets. Where the answer is 403, the workflow runs the
  same and the check shows red on the pull request, but nothing blocks the merge: whoever
  merges into `main` looks at the checks first.

## The candidate automation

`.github/workflows/candidate.yml` runs `lntt ci candidate` (`@lntt/lntt`) on three
`pull_request` events (`opened`, `ready_for_review`, `closed`), drafts included, and on
a push to `main`. One run at a time across the repository, so two pull requests opened
together find the same candidate. Every run sweeps the stranded pull requests and
brings the open candidate up to date with `main` before it handles its event: the
concurrency group keeps one pending run, and a newer one cancels it, so the next run
covers a dropped push. A conflict or a refused push is a warning on a green run, with
the comment on the candidate, in every run. In a `pull_request` run an error while
following `main` is a warning too, and the event is still handled; in the push run
following is the whole job, so only an error turns the run red. The script and the configuration are read from the default
branch.

It writes with the token of a **GitHub App of the organization**, generated in the job
by `actions/create-github-app-token`. `GITHUB_TOKEN` cannot open a pull request while
the repository keeps *Allow GitHub Actions to create and approve pull requests* off,
and turning it on would let any workflow approve one. The app's edits trigger the
other workflows like a person's: the candidate opens as a draft, so the CI skips it.

Until the app's credentials exist the workflow ends at its first step with a notice,
and pull requests stay where they are opened. To turn it on:

1. **Create the app** in the organization (Settings → Developer settings → GitHub
   Apps → New GitHub App):
   - **Repository permissions:** Contents *read and write* (the candidate branch, its
     empty commit, its rebase on `main` or the merge of `main` into it), Pull requests *read and write* (create the candidate, move a
     pull request, edit the body, comment), Issues *read and write* (comment on and
     close issues). Metadata *read* comes with them. Nothing else on the repository, and
     the organization permission Projects of the board (below): no approvals, no
     administration, no workflows. GitHub refuses an app's push that changes a file
     under `.github/workflows/` without the Workflows permission: when `main` brings
     such a change, the candidate's rebase or merge is pushed by hand.
   - **Homepage URL** (required by the form): this repository's URL.
   - **Webhook:** off. **Events:** none; the workflow brings the events.
   - **Where it can be installed:** only this account.
2. **Install it** with *Repository access: only select repositories*, and select this
   repository only.
3. **Store its credentials** in the repository (Settings → Secrets and variables →
   Actions): the app's **Client ID** in the variable `CANDIDATE_APP_CLIENT_ID`, and a
   generated **private key** (the whole `.pem`) in the secret
   `CANDIDATE_APP_PRIVATE_KEY`.

   For the board, grant the app the organization permission **Projects** *read and
   write*, and let the installation reach the Project. It is requested by a step of its
   own, so an app without it still runs the candidate; the board stays put, with a
   notice. The upstream check asks the app for the same permission to put the issue
   of a red on the board ([CI](./ci.md#upstream-tools)).
4. **Add the app as a bypass actor of the candidates ruleset** (*candidates: squash
   merge only*): it creates `candidate/<N>` with a commit and writes the candidate
   branch directly when `main` moves, which the ruleset's pull-request rule otherwise
   blocks.
5. **Repository settings:** rebase merge and squash merge allowed (the rulesets narrow
   each branch to one). *Automatically delete head branches* may stay as it is: the
   automation finds the pull requests left behind either way.
6. **Create the hotfix label**, the one named by `delivery.candidate.hotfix.label`,
   which the steps above do not create: `gh label create <name> --description "Stays
   on main, not on the candidate"`. Without it the label cannot be put on a pull
   request that must stay on `main`.

7. **Require the checks on `main`** where the plan has rulesets: the
   `required_status_checks` rule of
   [a pull request left on `main`](#a-pull-request-left-on-main), added to *main:
   rebase merge only* when that section says. Neither check needs the app or a
   secret.

**Rotating the key.** A pull request from this repository runs its own copy of the
workflow file, with the app's key in reach, so anyone with write access can use the
token in a run. When someone loses write access, generate a new private key in the
app, replace `CANDIDATE_APP_PRIVATE_KEY`, and delete the old key.

## The shared skills

A skill's guide is edited in `packages/lntt/skills/<skill>/` and ships with the next
release of `@lntt/lntt`. This repo installs its own stubs like any project: when a
change adds, removes or redescribes a skill (its frontmatter), `pnpm exec lntt sync`
runs on that branch and the stubs' diff goes in the same pull request; `lntt check`
fails in CI until it does. A project gets a new version of every guide with the bump of
`@lntt/lntt`, and runs `lntt sync` in that pull request when `lntt check skills` fails
([agent layer](../adr/agent-layer.md)).

## The Lunette plugin

The plugin holds the Claude Code hooks a project setting cannot carry (the `lntt review`
band, the issue titles on screen, the pane of what a session cited), in `packages/lntt/plugin/`, and ships with the next
release of `@lntt/lntt`, at its version
([one version](../adr/cli-runtime-and-publishing.md#one-version-for-every-published-package-one-release):
`scripts/packages-version.mts` sets and checks it). A project reaches it through `lntt
sync`, which writes the `directory` marketplace and the plugin into its
`.claude/settings.json`; Claude Code loads it in place from `node_modules`, so a bump of
`@lntt/lntt` is the update, and `lntt check` fails in CI while the entries are missing.
This repo loads it the same way, from the main checkout's `node_modules`: a change to the
plugin shows in a session once it is merged and installed there, or at once with
`claude --plugin-dir packages/lntt/plugin`. CI validates the marketplace and the plugin
with `claude plugin validate`, which refuses a hooks module the engine would not load
([agent layer](../adr/agent-layer.md#where-hooks-live)).
The issue titles are drawn under the block of a message that cites them
([how and why](../adr/agent-layer.md#what-a-number-means-is-shown-on-screen-not-asked-of-the-agent)).

## Vendored repositories

A repository vendored in `repos/` follows the version the repo pins
([Effect in `lntt`](../adr/effect-in-lntt.md#what-an-agent-reads-about-effect)). It is added once,
and moved to a new tag in the pull request that bumps the pin:

```sh
git subtree add --prefix=repos/effect https://github.com/Effect-TS/effect.git effect@<version> --squash \
  -m "chore: vendor Effect <version> in repos/effect"
git subtree pull --prefix=repos/effect https://github.com/Effect-TS/effect.git effect@<new> --squash \
  -m "chore: move the vendored Effect to <new>"
```

Each writes two commits, a squash of the tag and a merge, which no hook checks; `git subtree`
fetches the public repository over HTTPS, with no credential. The squash commit's message carries
the `git-subtree-dir` and `git-subtree-split` lines the next pull reads: the pull request is
squashed into the candidate with GitHub's default message, which lists its commits' messages, those
lines included, and they are never edited out.

## Releasing

npm publishing happens in CI only, never from a machine, with the one exception of a
new package's placeholder (below). One release publishes every
package of `packages/` that is not private, all at one version
([CLI runtime and publishing](../adr/cli-runtime-and-publishing.md)).

**Choosing the version.** Until 1.0.0 every release is a patch (`0.6.N`), one per
milestone, and the milestone is named after the version it ships. 1.0.0 is declared
only after months of intensive use across several projects, not when a piece of work
ends.

1. `node scripts/packages-version.mts set X.Y.Z`, and add the release's configuration
   fixture, `packages/lntt/test/fixtures/released/X.Y.Z.jsonc`: a file written by hand
   from the schema, with every field it knows at that release (the test checks it
   against the schema of the tag `vX.Y.Z`, so the completeness check runs when that tag
   exists in the checkout: in the release workflow, never in a dry run of a version not
   yet tagged), which
   `packages/lntt/test/config/released-configs.test.ts` validates against the current schema
   from then on. Commit both as `chore(release): X.Y.Z` directly on `main`; a release
   does not go through a pull request.
2. `gh release create vX.Y.Z --generate-notes`. The tag matches the packages'
   version, and every release ships the generated notes (the merged pull requests
   since the previous tag).
3. Add by hand what the generator misses: it lists merged pull requests only, so a
   user-facing change that landed as a direct commit (`git log vPREV..vX.Y.Z
   --no-merges`) goes in with `gh release edit vX.Y.Z --notes …`. The release bump
   and repo-internal commits stay out. A new check of `lntt validate` beyond the
   schema (a reference, a key the skills need) is named in the notes, with what a
   project's configuration needs to pass it: a file that passed before may not.

Publishing the GitHub Release starts `.github/workflows/release.yml`: it checks that
the tag is every package's version, runs lint, typecheck and the tests with the
scaffold smoke, and publishes each package through npm trusted publishing (OIDC,
`--provenance`, no npm token), skipping a version npm already has. Each package is
packed with `pnpm pack`, so its `publishConfig` applies, and npm publishes the tarball.

**A dry run** is a pre-release: set a pre-release version on a branch
(`node scripts/packages-version.mts set X.Y.Z-rc.N`, add the fixture of X.Y.Z as
step 1 of the release does, commit, push), then
`gh release create vX.Y.Z-rc.N --prerelease --target <branch>`. The workflow runs every
check, packs each package and passes the tarball to `npm publish --dry-run`; nothing
reaches npm. Delete the pre-release, its
tag and the branch afterwards.

Promoting a pre-release to a full release publishes nothing: the promotion fires
`released`, and the workflow runs on `published`. Release the version as its own tag.

**A new package** reaches npm by hand once, before the release that first carries it,
because npm configures a trusted publisher only on a package that exists:

1. Publish a `0.0.0` placeholder of every package npm lacks, with
   `node scripts/placeholder-publish.mts`, logged in to npm with publish rights on the
   `@lntt` scope. `--dry-run` prints which packages it would publish and writes
   nothing. A package npm already has, at any version, is skipped; `package.json` is
   restored after each publish. The placeholder only reserves the name and is never
   installed: published from the directory, npm ignores `publishConfig.bin` and
   `publishConfig.exports`, so a package that points its published `bin` and
   `exports` at `dist/` there ships its source entries in the placeholder.
   It is the only publish ever made from a machine
   ([CLI runtime and publishing](../adr/cli-runtime-and-publishing.md)); the version
   set by the release bump is untouched.

   **Run it in a terminal a person can answer.** `npm publish` asks for 2FA through a
   browser prompt and waits for it; from an agent's shell or a `!` command in Claude
   Code it fails with `EOTP`, and the script refuses to start without a terminal. A
   failed attempt may still leave a `0.0.0-stage` placeholder ("Temporary package
   placeholder for staged publishing") on the registry with nothing in *Staged
   Packages* to approve. That placeholder is enough to configure the trusted
   publisher (step 2), and the script skips it because `npm view` returns it.
2. On the package's page on npmjs.com, Settings → Trusted publishing: repository
   `LunetteOrg/starter`, workflow `release.yml`, with **allow `npm publish`**
   ticked; a configuration created after 2026-09-03 otherwise allows only
   `npm stage publish`. npm's form discourages *Allow npm publish*; the
   release process ticks it on purpose (*Discarded directions*).
3. Run the CI release within two days: an unused trusted publisher configuration
   expires.

## Discarded directions

- **Publishing from a developer machine.** The token would live on a laptop, and
  nothing would check that the tests ran on the published code.
- **Staged publishing for every release** (leave *Allow npm publish* unchecked, as npm
  recommends). Each release would wait for a maintainer's 2FA approval on npmjs.com,
  and `release.yml` would publish with `npm stage publish` (an npm that has it) instead of
  `npm publish`. A release is already gated by the tag, the tests and the person's go
  to publish the GitHub Release, and the approval would only add a second wait on the
  same decision.
- **The body's retrospective block as a gate in CI.** Editing a body starts no run, so
  a red check would stay red after the block is filled, until the next push.
- **The candidate's retrospective block in its body.** The automation rebuilds the body
  at every squash; the block would have to survive a rewrite by a script that does not
  own it.
- **The candidate's retrospective written when the batch is complete.** By then the
  orchestrator's context may be compacted or its session gone, and the block is rebuilt
  from the pull request bodies and a summary (candidate 7, #176).
- **A retrospective published as an issue.** The board would hold the report beside
  the work it proposes; the report is a Discussion, and only the adopted proposals are
  issues.
- **Release pull requests.** A version bump has nothing to review that CI does not
  already check.
- **GitHub's merge queue.** It is the mechanism built for this. The flow here is the
  one the templates ship to their projects, which are private and on plans without a
  merge queue, and this repository exists to try that same flow: a merge queue here
  could not be tested for them.
- **Taking the culprit's commits out of a red candidate.** It rewrites a branch that a
  preview or pre-production environment may be running, removing from it what people
  are looking at, and turns the merged pull request's `Closes` into `Refs` by hand.
- **A fixed `candidate` branch, or one created every day by a cron.** A cron opens
  candidates on days without work, and a pull request opened before it has nowhere to
  go; a fixed branch has to be reset after every merge. A numbered candidate created
  when needed exists only with work in it.
- **Squashing the candidate into `main`.** One commit per batch: a revert, a blame or a
  bisect would land on the whole batch instead of the pull request.
- **Keeping pull requests in draft until the squash.** GitHub does not merge a draft:
  it would be marked ready right before the squash, starting the CI at that moment.
- **`Closes` lines in squash messages as the only way to close issues.** They depend on
  each message being written right and on a merge method that keeps them; the
  automation closes issues whatever the method, and the messages stay as the net.
- **Always rebasing the candidate when `main` moves.** With pull requests open into
  it, every branch on the candidate would have to rebase and force-push in cascade.
- **Always merging `main` into the candidate.** With nobody standing on it, a merge
  history serves no one, where a rebase keeps it linear.
- **Following `main` only on the push event.** A newer pending run of the concurrency
  group cancels the push's run, and the candidate would stay behind until the next
  push to `main`.
- **`GITHUB_TOKEN` with *Allow GitHub Actions to create and approve pull requests*.**
  The same setting lets any workflow approve a pull request.
- **Creating the `In release` option from the automation.** The automation runs on
  every candidate event with the app's token; an option it added would change the
  Project of every repository that shares it, with no person looking. A missing option
  is a notice, and `lntt board sync` adds it with the person's go.
- **One status per candidate** (`In candidate 3`). The options would multiply with the
  candidates and every move would rewrite one; the candidate's number is already in the
  issue's comment.
- **A comment from the automation on a pull request it did not move.** The run that
  would write it is the one GitHub dropped; a check that never reports, required,
  still blocks the merge.
- **Re-running the candidate automation on more events** (a push, an edit) to catch a
  dropped `opened`. It narrows the window and moves nothing when every event of the
  pull request is dropped, which is the case seen in pelion.
- **A personal access token.** The writes would be one person's, with that person's
  rights on every repository they see, and they stop when the person leaves.
