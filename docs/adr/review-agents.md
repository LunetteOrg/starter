---
status: accepted
date: 2026-12-10
tags: [review, agents, models, cost, lntt]
---

# Reviews by agents with no context, configured per project

## Context

A change is reviewed on the machine before its pull request is marked ready
([delivery](../process/delivery.md)). Done by the agent that wrote it, the review
shares the author's assumptions: it rereads the change with the model that produced
it, its tests confirm the design they came from, and it misses the inputs nobody
thought of. A reviewer started without that context finds them. Which agent reviews,
on which model, decides both what is found and what it costs, and left to each session
it is decided again every time, usually on the expensive model that wrote the code.

## Decision

The project configures who reviews (`delivery.review`); `lntt review` runs a round the
same way every time; the `review` skill keeps the judgement.

- **Lenses** are named in `delivery.review.reviewers`, each with the agents that review
  through it (`with`: `claude` or `opencode`, a model, an effort for claude) and the
  `paths` it covers. `decisions`, `code` and `tests` ship their briefs in
  `packages/lntt/agents/review/`; a project's own lens (a template's design or
  Storybook check) brings its `brief`, a file of the repository. A lens may list
  agents of several providers, so the blind spots of one model are not the review's.
- **What a script can check, a script checks.** A lens named after an area of
  `lntt check` (`decisions`, `tests`) gets `lntt check <area> --base <first commit read> --json`
  in its prompt, run before the reviewers, and its brief keeps only what needs
  judgement: violations, unrecorded decisions, the prose and the figures of the records
  the change touches. Each `FAIL` comes back as a warning at its line, since it breaks
  a recording rule; a contradiction with an accepted record stays a blocker. So the
  decisions lens runs on a cheap model, and a broken reference or a residue is found
  the same way every round. The `tests` lens gets `levels`, `focus` and
  `rules` the same way, and keeps the level of each test, the stubs, the expected values,
  the behaviour no test reaches and which change to a line a test would
  miss ([test checks](./test-checks.md)).
- **A round runs no test.** It reads: the static checks of `lntt check`, the reviewers,
  the citations, the verifiers; no coverage run, no scratch copy of the head. A test the
  `tests` reviewer suspects would still pass with the line wrong is a note that says, in
  words, which change to the line no test would catch. When the tests run is the delivery process's
  ([delivery](../process/delivery.md)); coverage belongs to a periodic check of the whole
  project (#311), not to a round or a pull request.
- **Every finding is cited before it is verified:** `lntt check cite` reads its line in
  the working tree, which a round keeps clean at the head. A finding on a line past the
  end of its file is refuted there, by `lntt check cite`, and costs no verifier; the
  others take the line's text to their verifiers. A file that is not there goes to the
  verifiers: the change may be the one that deletes it.
- **A vendored path is not the project's:** a file inside a folder that `.gitattributes` marks
  `linguist-vendored` (a repository copied in to be read, never changed: `repos/` here; the
  pattern names the folder's files, since an attribute set on a folder does not reach them) is
  left out of a round's files, its diff and the lines the branch wrote, and out of the files `lntt
  check` reads (`packages/lntt/src/platform/git.ts`, a pathspec with `attr:linguist-vendored`). A
  branch that changes such a path sends none of it to a reviewer, and a check never reads it as
  the project's tests or records. A project marks its vendored folders there, and no key of the
  configuration repeats the list; a project that marks none has every path read.
  - **The marking is the base's.** A round reads the attributes from the branch's merge base
    (`git --attr-source`), and `lntt check --base <ref>` from that ref; a check with no base reads
    the working tree's. A branch that widens the marking hides none of its own changes from the
    round that reviews it. A branch that narrows the marking gets the changes it makes inside the
    folders it unmarks reviewed by no round: they are in its diff from the merge base, which
    still marks them, and a later branch starts past them. `--attr-source` takes git 2.40 or
    later: an older git fails the round and the check with its own message.
  - **A file at the top is never left out,** `.gitattributes` first: the change to the marking is
    always in the diff.
  - **Where each reads:** a round reads the whole project whatever folder it starts in; `lntt
    check` reads the project's root, a folder below the top when the project is nested.
- **Every reviewer starts with no context but its prompt** (the brief, the range, the
  files, the diff, the decision logs, the results of `lntt check` for its lens, on
  stdin) and **can only read**: `claude -p` with Read, Grep and Glob and no MCP server,
  `opencode run` with an inline agent that denies every tool and allows the read ones
  back. The tools are what makes it read-only, not
  the brief.
- **The project's phase is in the prompt.** With `project.phase` set to `development`,
  the common frame of every lens and the verifier's prompt carry one list,
  `packages/lntt/agents/review/before-production.md`, of what is not a finding before
  production and of what holds anyway; a verifier refutes a finding that list excludes,
  citing it. In `production`, or with no phase, the prompts carry nothing of it and the
  lens briefs name none of those rules.
- **Adversarial verification:** every finding at a severity in `verify.severities`
  goes, at once, to every verifier in `verify.with` other than the agents that found it,
  each briefed to refute it; when those
  left are all optional, the required finders verify too, so a finding always has a
  required verifier. The verdict counts the
  verifiers that answered: all confirm, confirmed; all refute, refuted, kept out of the
  author's list with the proofs; otherwise undecided.
- **Rounds:** the first reads the branch from the base (`--base`, else the one every
  `lntt` command resolves: [worktree tooling](./worktree-tooling.md#decision)), later ones the commits after the
  last reviewed one, with fresh reviewers. When that commit is no longer in the branch (a rebase,
  an amended commit), the round reads the whole branch again. Findings still open go back to the verifiers
  on the new head, except the notes, which stay open with no verifier. The
  state and the ledger are one file each per branch, named by the branch, every character
  percent-encoded and a capital as `%` and its lower-case hexadecimal code (`feat/1/x` is
  `feat%2F1%2Fx`, `Fix/A` is `%46ix%2F%41`), so a round on one branch touches nothing of
  another's, two names differing in case stay apart on a case-insensitive filesystem, and
  closing a worktree takes nothing with it. They live in the clone's common git
  directory (`<common dir>/lntt-review/state/` and `ledger/`), which every worktree of
  the clone reaches; `review.stateDir` in the operator's profile (`lntt operator`), else
  `delivery.review.stateDir` in the project configuration, names another place, with a
  folder per repository (`<org>/<repo>`, from the origin URL; `local/` and the first 12
  hexadecimal digits of the SHA-1 of the clone's common git directory with no origin, or
  when an org or repo is `.` or `..`) inside it. The operator's place is an absolute path or
  starts with `~`; a project's relative place starts at the main checkout (the git directory
  of a bare clone). The operator's own place is personal and never in the project
  configuration; a project value is its default for everyone. A state or a ledger a worktree
  kept in its own git directory before the place existed is moved in on the first look, once:
  the newer of the two files wins, the place's when they are as old, and one that cannot be
  read is set aside with the suffix `.unreadable`. The lock and the progress
  file belong to a running process and stay in each worktree's own git directory. The
  state is read with `lntt review status` (each level folded and a summary, `--json`, or
  `--query` for a part), never from those files. `lntt review status --clear` removes the
  current branch's state, ledger and progress once the branch is merged, or its state at
  once when it cannot be read, never while any holder of the worktree's lock runs; `--prune` removes
  the state and ledger of every branch that is gone (no local or remote-tracking branch of
  that name, or a local one whose upstream is gone, as GitHub deletes the head branch on
  merge), never a branch checked out in a worktree, and leaves any file whose name is not
  the key of a branch; `--dry-run` says what it would remove.
  The command's exit codes and JSON fields are in the package
  README. A round prints the same summary on stdout, its whole result staying in the
  state. A
  clean round (exit 0) leaves no finding open (below) and no reviewer or verifier that
  failed. A finding is a bullet with its severity,
  an anchor (a line as `:12`, a range, a column or a list, each naming its first line,
  and an optional parenthesis after it; a path with a space goes between backticks,
  bold stars around them allowed, and is read whole, any other anchor ends at its first
  space) and its text (the action after a last separator,
  when there is one), wrapped over as many lines as the reviewer likes. A finding may
  name several places (`a.md:24-32 e :34-37`): the first is the anchor, checked and
  cited; the others stay in the text, unchecked. A line with no path-like token before
  the separator, and a `not checked: …` note, have no anchor. A reply with neither
  findings nor `no findings` counts as a failed reviewer. A finding line with no text
  does not drop the reply: the readable findings stand, the lines that cannot be read
  are reported in `partial` with the whole reply, and the round is not clean. A round
  with a failure or a `partial` lens does not move the reviewed commit; an optional
  agent never keeps it from moving, neither by failing nor by an unreadable line, which
  goes to `skipped` with the agent's readable findings standing. A failed reply
  keeps its whole text in `failed`. A fresh finding at the anchor of an open one joins it,
  and raises it when it is more severe: the open finding takes its severity and its text,
  and goes to the verifiers. A round runs
  on a branch (a detached HEAD is refused) whose head does not move until it ends.
- **A finding is worth the author's action.** A reviewer writes a note only when leaving
  it has an effect it can name: a possible bug, a test that does not guard a line that
  matters, a record that says something false. A pre-existing finding follows the same
  rule. A fact of another tool or service that the record gives with its version, its date
  or its source is not a finding.
- **Every finding ends, whatever its severity.** It is open until it is *fixed*, *dropped*
  with a reason, or *followed up* by an issue, or until the verifiers, `lntt check cite` or
  its own reviewers refute it. A branch is clean when nothing is open, the pre-existing
  findings included, and it is read from the state and the ledger each time: the reply that
  ends the last finding makes the branch clean with no new round.
  - **A blocking finding does not end by the author's word alone.** The round's `blocking`
    names the severities: blockers and warnings in the first `warningRounds` rounds,
    blockers alone after them, since later rounds find the edge cases of the fixes before
    them. It ends when the next round's verifiers refute it on the fixed head, when its
    reviewers withdraw it, or by a person's decision.
  - **Any other finding, a pre-existing one whatever its severity, ends by the author's word:**
    a one-line reason to drop it, which the person reads in the pull request body, or the
    commit that fixes it.
  - **A declared fix is read by a round.** `lntt review reply <finding> --fixed` closes the
    finding at the head, and refuses when no commit came after the round that found it;
    while no round has read that head, the branch is not clean. A round with no file to
    read (an empty commit, vendored files alone) has not read it.
  - **An issue follows up a finding when a person confirms it.** The author proposes the
    effect and the title; with no confirmation the finding is fixed or dropped.
    `lntt review reply <finding> --issue <n>` reads on GitHub that the issue exists, in the
    repository `gh` works on (`gh repo set-default`).
  - **A person's decision is declared, not proven.** `--decided "<reason>"`, and `--issue` on
    a blocking finding, are the person's: lntt cannot tell who typed them, as with
    `lntt review allow`, so the pull request body shows each with its severity and
    `decided by a person`.
  - **`lntt review reply` stops when in doubt.** `--fixed`, `--issue <n>` and
    `--decided "<reason>"` exclude each other, and each excludes an answer: words left over, such
    as those of a reason with no quotes, exit 2 and close nothing, so no finding ends in a way
    other than the one written. An answer that holds a flag is quoted, one that starts with a
    dash follows `--`.
  - `lntt review status --body` prints the findings the pull request body lists: the
    dropped, the ones their reviewers withdrew, the followed up and the pre-existing, each
    with its end, and any finding still open, as `open`. `lntt check body`
    fails on a list item that starts with a finding's id and does not say how it ended; a
    finding named only in prose is not recognised.
- **The branch keeps a ledger**, next to its state, in the place described above: every
  finding that ended, and the pre-existing ones from the round that finds them. *Fixed*: one
  carried from an earlier round and refuted on a later head, with that head, or declared
  fixed, with the commit. *Refuted*: a fresh one refuted, with the proof (the verifiers',
  `lntt check cite`'s), or withdrawn by its reviewers, with the author's answer. *Dropped*,
  with the reason; *followed up*, with the issue. Each entry keeps
  what its line read when it entered. Only a round with no failure and no `partial`
  lens adds to it, since the next round reads its range again; a ledger that cannot be
  read is said and started again. An entry an older lntt wrote as *accepted open* is an open
  finding, and a reply ends it. The reviewers get the entries on the files of the
  change and those with no anchor, each verifier the entries on its finding's file but
  the pre-existing ones (below), and
  both are told that a finding an entry covers is reported again only when the
  code it cites changed. A fresh finding at the place of an entry, on
  a line that reads the same and at a severity no higher, goes to the round's `repeated`
  list with the entry it repeats and that entry's text: shown, never verified, never
  open. The match is by place, so the author reads each against the entry's text. A finding on a
  changed line, or at a higher severity, is a new finding.
- **A finding on a line the change did not touch, which the change does not contradict,
  is pre-existing.** Any lens may report one, with `[pre-existing]` after its severity.
  The reviewer judges the contradiction; lntt proves the line untouched, against the
  lines the branch wrote from its merge base (`git diff -U0`, the new side of each hunk,
  whatever range the round reads; a diff with a file header it cannot read leaves no
  line untouched), and drops the mark from a finding on a line the branch
  wrote, with no line, or marked by only some of the reviewers that found it: that one is
  reported as any other. A pre-existing finding goes to the round's `preexisting` list
  and enters the ledger, open, in the round that finds it. It goes to no verifier, and a
  later round does not report it again: a fresh finding marked
  pre-existing at its place, on a line that reads the same and at a severity no higher,
  is a repeat. One at that place without the mark says the change now contradicts it:
  it is verified as a new finding, and the verifier is not given the pre-existing entry
  as a reason to refute it. `lntt review` and `lntt review status` list the open ones
  after the branch's own (`--json`: `preexisting` has every one, with how it ended).
- **A run with no file to read** (no new commit, an empty one, vendored files alone) is not a
  round and does not count toward `maxRounds`: it blocks as the round whose number it keeps. A branch with no state of its own starts at
  round 1. A `warningRounds` not below `maxRounds` leaves no round where only
  blockers block: the schema cannot compare two keys, so `lntt validate` says it as a
  warning (the file stays valid), and so do `lntt review --plan` and every round.
- **A branch takes at most `maxRounds` rounds:** later rounds find ever smaller things,
  and most of a pull request's time and cost went into them. Every round counts, one
  with a failure too. The round past the limit does not start; `lntt review` exits 3
  with what is still open (every open finding of the branch, the ledger's included, and the
  failures of the last round), and the person decides: more rounds for that
  branch (`lntt review allow <rounds>`, kept in its state, the configuration
  unchanged), or how each open finding ends. A branch `lntt worktree start` started gets
  them sent to whoever it reports to, without waiting
  ([worktree tooling](./worktree-tooling.md)): stderr says `lntt review: limit: sent <id>`
  (`already sent <id>` while that branch's earlier message waits for its answer), and the
  `limit` event carries `asked` (`id`, `to`, `path`). stdout is the last round's summary;
  stderr and the message carry the branch's review cost so far, the line
  `lntt review cost` prints. A run with no
  file to read is never stopped.
- **Load:** at most `perProvider` required agents of one provider run at once, and as
  many optional ones in a queue of their own, the others waiting their turn; a provider
  given dozens of sessions at once queues them until they time out. A slow optional
  agent never holds a required agent's turn. An agent marked `optional` (a free model)
  that fails is reported in `skipped` and does not fail the round; once the others have
  answered it has `optionalGraceMinutes` more, then it is stopped, so a round never
  waits on it.
- **Nothing runs forever:** each agent stops at `timeoutMinutes`, the whole round (or a
  reply) at `roundTimeoutMinutes` (the round fails and keeps what it gathered), an
  interrupt keeps the waiting agents from starting, and an agent that
  ignores SIGTERM gets SIGKILL five seconds later: `lntt review` exits once its agents are
  released ([Effect in `lntt`](./effect-in-lntt.md#how-a-command-runs-is-interrupted-and-exits)). On macOS
  `caffeinate` keeps the machine awake while the round runs.
- **One lock per worktree:** a round, a reply and `lntt review allow` share one lock in
  the worktree's git directory, which holds
  the pid and the command of its holder. Any of them refuses to start while another holds
  it, and names the holder and its pid. The holder touches the lock (`HEARTBEAT_MS`); the
  lock is the holder's while its pid answers (`EPERM`, a process of another user, is an
  answer), or while it was touched within `FRESH_MS`, so a holder in another pid namespace
  is not taken for dead; a lock untouched for 12 hours is dead whatever its pid answers,
  as pids are reused. A lock whose holder is gone is removed under a guard file, so of two
  runs that find it dead the second leaves the lock the first created. `lntt review status`
  and `--clear` name the same holder, and its pid is the `running` of `status --json`,
  whichever command holds the lock. A lock an older lntt wrote holds a pid and no command:
  it is named "a round" (another lntt command in a refusal).
- **Progress is a contract:** stderr starts with the line `lntt review: reviewing <commit> <subject> (<branch>)`, the commit the round
  reads, then carries a line when each agent starts and ends
  (with its tokens), `failed` or `skipped` for one that did not answer, the agents still
  running every 30 seconds, `round N done` at the end, `error:` for a round, a reply or
  `allow` that could not start or failed (a defect of `lntt` too, before its stack) and
  `limit:` for one past `maxRounds`; after `round N done` and with `limit:`,
  `branch total: <line>`, the branch's review cost so far. The `review` skill wakes on `failed`,
  `error:`, `limit:` and `round N done` only. The same goes as JSON events, one per
  line, to `<git dir>/lntt-review.progress`: the round with the pid of `lntt review`
  and the Claude Code session that started it (`CLAUDE_CODE_SESSION_ID`, or none),
  each phase with its total, each agent's start and end, a beat every 15 seconds, the
  end, the error, or the limit with the findings and failures still open. A file that cannot be
  written fails no round: its events are lost, stderr carries the lines. `lntt review
  allow` starts the file again with an `allow` event, so the limit leaves the band. The
  `lunette` plugin's band reads it and draws the round above the Claude Code prompt, with no Claude turn (a spinner, the
  phase as a bar, the tokens, the agents running), and tells a dead or silent run from a
  working one. Every session open in the checkout reads that file, so the band draws a
  round only in the session that started it; a round started outside a session (a
  terminal, an older `lntt`) shows in every session of the checkout. The plugin reads
  its session's id from Claude Code at every refresh (it changes on `/clear`); a session
  that cannot read it shows only rounds started outside a session. `/review-status` says when the round
  belongs to another session.
- **Seen where the person works:** under a Claude Code session in Orca, each agent is
  announced as a subagent of that session (Claude Code's `SubagentStart` and
  `SubagentStop`, sent through Orca's hook script, the start repeated every two seconds
  while the agent works, since Orca drops subagents when the parent's turn stops). When the
  round ends, the agents still running are stopped and the last events get up to two seconds
  to reach Orca, so a hook script that hangs never holds the round. This
  follows an internal Orca protocol: one small adapter, silent when any piece is
  missing. The agents themselves get none of the host's hook variables, so they never
  report as the session that started them.
- **A conversation inside a round:** `lntt review reply` resumes the sessions of the
  reviewers who found a finding with the author's answer, which the state keeps on the
  finding (kept or withdrawn, and carried with it while it stays open); it closes when
  they all withdraw it. A disagreement that remains goes to the person. Only a blocking
  finding is discussed: for any other the answer is the reason it is dropped, and no agent runs.
- **The runner is a use case of its own** (`askAll` in `src/review/app/ask-agents.ts`, over the port
  `Agents`): several agents and providers asked at once, headless and read-only, for any practice that
  needs it. The library exports it as a `Promise` over the caller's own `Spawn` (`src/lib/review.ts`).

## Consequences

### Positive

- The model that reviews is chosen once per project, cheaper per lens where a checklist
  suffices, and the same for every session and person.
- The agent running the review decides only what needs judgement: fix, answer, ask.
- Findings that do not survive a refutation never reach the author.
- A ready pull request leaves nothing open: what is not fixed has a reason or an issue.

### Negative / accepted risks

- Each reviewer is a process on the machine with the person's agent accounts; a round
  costs one call per agent and lens, plus one per verifier and finding.
- The author alone drops a note or a pre-existing finding: a wrong reason is seen only by
  whoever reads the pull request body.
- A failed round counts toward `maxRounds`: a reviewer that keeps failing can bring a
  branch to the limit with nothing found, and the person decides there.
- The band knows a round only from its progress file. With one that cannot be written from the
  start it draws nothing; with one that stops taking writes it says there is no news from
  `lntt review` and, once the process ends, that the round stopped without finishing, when it
  may have ended well. stderr and `lntt review status` say how it went.
- The diff travels in the prompt: a very large change may not fit an agent's context.
- The adapters follow `claude -p` and `opencode run`, whose flags change; the tests pin
  the calls, a trial round against the real tools confirms them.
- opencode reports no cost: a round's `cost` covers only the agents that report it, and
  the cost line names, round by round, the agents that reported no tokens or no USD.
  A state saved before `rounds` existed has no cost for its rounds: the line names them
  (`not recorded: rounds 1, 2`) and `total.unrecorded` lists them.
- The diff and the files a reviewer reads go to the provider of each configured agent,
  with that provider's terms on data (free models among them). Configuring an agent is
  the project's choice; `lntt review` names the destinations in `--plan` and in every
  round, and the schema says so where the agent is written.

### When to deviate (revisit triggers)

- An agent gains a read-only headless mode of its own (an equivalent of `--tools`):
  it joins `kind`.
- Another lens has checks that need no judgement (a lint script): they become an area
  of `lntt check` named after the lens, and its brief drops them.

## Discarded directions

- **A lock taken over by removing the file and creating it again.** Two runs that both
  found a dead lock could each remove the other's new one and both run (two reviews of
  one worktree ran at once in #287); the removal is serialised by a guard file.
- **A lock live only by its pid.** A holder in another pid namespace, or of another
  user, is not seen as running by `kill(pid, 0)`; the heartbeat and EPERM decide too.
- **A lock dead as soon as its heartbeat stops.** A holder in a long synchronous step
  stops its heartbeat while its pid answers, so a quiet lock proves nothing while the
  pid answers.
- **One state per worktree, in the worktree's git directory.** A review on another branch
  in the same worktree overwrote the state and the ledger of the branch before it, closing
  the worktree deleted them, and the other worktrees of the clone could not see them.
  One file per branch in the common git directory has none of the three.
- **A state file named by the branch as it is written.** On a case-insensitive filesystem
  `Fix/A` and `fix/a` would share a file; the name encodes capitals too.

- **A repeat of a closed finding matched by its wording.** A reviewer words the same
  finding differently every round, so a match on the text would almost never hold; the
  place and the line's text decide, and the author reads the entry's text beside it.
- **A pre-existing finding told by the diff alone.** lntt can prove a line untouched, not
  that the change leaves it right: a record line the change makes wrong sits on an
  untouched line too, and must block. The reviewer marks, lntt checks the line.
- **A pre-existing finding verified.** The author's word ends it, so a verdict would decide
  nothing.
- **An issue opened for each finding left.** Many are not worth one; the author proposes,
  the person confirms.
- **Notes left open in the pull request.** Nobody reads them again after the merge, and a
  list of them hides the one that mattered.
- **The reviewers resumed for a note.** The exchange costs more than the note; the reason in
  the pull request body is read by the person.

- **The harness's own subagents** (Claude Code's Agent tool, opencode's agents). Claude
  Code takes only a few model aliases there and opencode fixes the model in the agent's
  definition; neither reaches the other's providers, and each session would decide the
  mechanics again.
- **Agent definitions generated into `.claude/agents/` and `.opencode/agent/`.** A second
  way to start the same reviewers, which drifts from the one `lntt review` uses.
- **Read-only by instruction in the brief.** A reviewer with a tool that writes can use
  it; only the tools it is given hold.
- **One reviewer that also verifies.** It defends what it found; a refutation by an
  agent needs a fresh one, on another provider when one is listed.
- **The branch's own marking for a round.** A branch that adds `* linguist-vendored` to
  `.gitattributes` would leave every change of its own out of the round that reviews it.
