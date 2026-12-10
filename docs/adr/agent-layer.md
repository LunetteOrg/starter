---
status: accepted
date: 2026-11-02
tags: [agents, skills, configuration, operator, templates, hooks, plugin]
---

# The agent layer

## Context

Every Lunette project works with coding agents through skills, instructions and a
handful of values: the GitHub project, the CI provider, the decision logs, the
language records are written in. Projects scaffolded from the same template grow the
same skills, and those skills drift apart for one reason: the project's values are
written inside them. A skill that names its project's board fields cannot be installed
anywhere else, and a fix made upstream cannot reach a project whose copy was edited.

The agent also needs to know who it is talking to: someone who wants every git step
explained, or a developer who wants none. That is personal, it must never be
committed, and it has to reach every worktree, since agents work in worktrees and git
shares no untracked file between them.

## Decision

### An installed skill is never edited

Skills hold procedure. Everything particular to a project lives outside them, in two
places a skill reads:

- **Values** in `.agents/config.jsonc` or `.agents/config.yml` at the repository root
  (one of the two), validated by `packages/lntt/schema/config.schema.json`, and by
  `lntt validate` for what a schema cannot express (a value that must name an entry
  of another list) and for what every reader would fail on if the schema required it
  (a key the skills need, so a section written in steps still loads).
  Sections are named after fixed process areas (`recording`, `board`, `ci`,
  `delivery`, `cycle`, `spaces`, `team`, `local`, how the project runs on a developer's machine: `local.ports`, the base ports `lntt env` moves per worktree); a section is added when a skill needs it. A short reason for a value is a comment next to it. A section that a
  platform serves names it (`board.provider`), keeps that platform's own keys under its
  name (`board.github`) and the concepts every platform shares beside it; a skill of
  that platform, its adapter, does the reads and writes (`github-board` for `github`),
  and the other skills hand them to it.
- **Prose** in `docs/process/<area>.md`: the mechanisms and longer reasons a value
  cannot express. Kept apart from technical decisions; it cites configuration keys and
  never repeats their values.

Scripts and skills read the configuration through `@lntt/lntt` (`lntt get <key>`),
never with `jq` or `JSON.parse`: the file has comments, and writes must keep them. A skill that finds its section missing stops and proposes it;
it never guesses.

### The shared skills come with `lntt`; a project holds their stubs

The shared skills (`commit-message`, `coordinate`, `decisions`, `github-board`,
`plan-round`, `retrospective`, `review`, `roadmap`) ship
inside `@lntt/lntt`, in `packages/lntt/skills/`.
`lntt guide <skill>` prints a skill's guide from the installed package, with the folder
its relative links start from, so a skill and the `lntt` it calls are always one
version: the project's lockfile.

`lntt sync` writes a stub of each skill into the two directories the clients read at
the project root, as their documentation states it in October 2026:

- `.agents/skills/`, read by Codex, OpenCode, Gemini CLI and Cursor;
- `.claude/skills/`, read by Claude Code, which reads no other project directory.

A stub folder holds its `SKILL.md` only, and `lntt sync` removes anything else from it.
The stub holds the skill's frontmatter, for discovery, a marker line, and one instruction:
load the guide with `pnpm exec lntt guide <skill>` before acting (the project's `lntt`,
[below](#agents-call-pnpm-exec-lntt)). The stubs are committed, so a fresh clone or a
cloud session knows every skill before an install. A bump of `@lntt/lntt` updates every guide with no other step;
the stubs change only when a skill is added, removed or redescribed. `lntt check
skills` fails on a stub that is missing or edited, or that names a skill the package
does not have; when to run `lntt sync` is in [delivery](../process/delivery.md#the-shared-skills).
The project's own skills sit beside the stubs and are left alone: `lntt sync` writes
nothing while a folder of the project's own has a shared skill's name, and `lntt check
skills` names it.
The other check areas skip the stubs.

### Agents call `pnpm exec lntt`

The skills, the briefs, the `AGENTS.md` block and the hints the CLI prints write every
command an agent or a person runs as `pnpm exec lntt …`: the project's version, from its
lockfile, so the first call works in any shell, with or without mise. A Lunette project
uses pnpm, and installs `lntt` in the project (`node_modules/.bin/lntt`), not globally: a
bare `lntt` resolves only where that directory is on `PATH`. Prose that names the tool
(the decision records' included), the usage lines that give a command's synopsis, the
prefixes of its output, and the settings hooks, which run `node_modules/.bin/lntt`
(`packages/lntt/src/sync/domain/claude-settings.ts`), keep the bare name.

The starter's `mise.toml` puts `node_modules/.bin` on `PATH` (`[env] _.path`), for a
shell where mise is fully activated. Observed in November 2026 with mise 2026.10.19 on
macOS, where login shells activate mise with `--shims` (`~/.zprofile`) and interactive
ones with `mise activate zsh` (`~/.zshrc`), by `command -v lntt` in a worktree of this
repo with `_.path` in `mise.toml`:

- an Orca terminal (`orca terminal create`, shell `-/bin/zsh`, interactive and login):
  `node_modules/.bin/lntt`;
- the Bash of a Claude Code session started from `zsh -l -i` in the worktree: found, from
  the terminal's `PATH`, which it inherits;
- `zsh -l -c` (login, not interactive: shims only): not found;
- the Bash of a Claude Code session started before `_.path` was added: not found, since
  its `PATH` is fixed when the session starts;
- `mise exec -- sh -c 'command -v lntt'`: found.

`_.path` is a convenience for a fully activated shell, and nothing an agent is told
relies on it. The template takes it when it adopts `@lntt/lntt` (#60).

### Operator context is personal and found from any worktree

The operator profile has its own schema (`packages/lntt/schema/operator.schema.json`:
name, handle, role, language, confidence per topic, accounts, workspace, and
`review.stateDir`, the place `lntt review`
keeps its rounds in) and is read,
in merge order, from:

1. `~/.agents/operator.{jsonc,yml}`, for every project;
2. `<main checkout>/.agents/local/operator.{jsonc,yml}`, found from any worktree
   through `git rev-parse --git-common-dir`;
3. otherwise `~/.agents/projects/<org>/<repo>/operator.{jsonc,yml}`, for a checkout
   that has none (a fresh clone, a cloud session).

The project profile wins key by key; with no profile the speaker is a developer.
`.agents/local/` is git-ignored in this repo and in every template. Free notes sit
next to the profile (`.agents/local/operator.md`, `~/.agents/AGENTS.md`); what other
people need (handle, role, ownership) goes in the tracked `team` section instead.

`.agents/` is the directory agents already share: `npx skills` and the Agent Skills
guidance use `.agents/skills/` and `~/.agents/skills/` across clients.

### Where hooks live

A hook goes in the `lunette` plugin only when a project setting cannot carry it: the
hooks that change what Claude Code draws (the `lntt review` band above the prompt and
`/review-status`, the issue titles in a message and the pane of the issues a session
cited). Every other hook goes in the
project's `.claude/settings.json`, written by `lntt sync` beside the project's own
hooks. A settings line runs the worktree's `lntt` and reaches a cloud session; the plugin
does neither (below). It is the path the skills take, and `lntt sync` can write the
same line in another agent's hook format.

The plugin ships inside `@lntt/lntt`, in `packages/lntt/plugin/`, at the package's
version, with the marketplace that lists it at the package root
(`.claude-plugin/marketplace.json`). It sits in a folder of its own because Claude Code
reads a plugin root's `skills/` and `agents/` as components, and the package root holds
the guides and the `AGENTS.md` block there. `lntt sync` writes into
`.claude/settings.json` a `directory` marketplace, `./node_modules/@lntt/lntt`, and
enables the plugin from it; `lntt check plugin` fails while either is missing or points
elsewhere. A file that is not JSON, or whose keys do not have the shape Claude Code
reads, `lntt sync` refuses without writing: it is fixed by hand first. Once the folder
is trusted Claude Code loads the plugin in place at every session start, with no install
step and whatever its version string, so a bump of `@lntt/lntt` is its update. The path
resolves against the main checkout: every worktree of a repository loads the plugin the
main checkout installed (Claude Code's documentation of plugins for an organization,
October 2026). The plugin cannot import `lntt`, so it reads `.claude/settings.json` with
a reader of its own, which drops comments, trailing commas and a leading byte order mark
as `lntt` does (`lntt sync` writes the file back without the mark).

One settings hook is Lunette's (`packages/lntt/src/sync/domain/claude-settings.ts`), told
from the project's own by its `statusMessage`: `lntt sync` replaces a hook with that
message and a different line, so the message of a hook stays the same across versions.

- **Install**, at `SessionStart`: when `node_modules/.bin/lntt` is missing, it installs
  the dependencies with pnpm, the manager of a Lunette project, or with `npm ci` in a
  project that has only a `package-lock.json`; another lockfile (yarn, bun) gets pnpm
  too. It installs `lntt`, so it is a shell line that needs no `lntt`.

The typecheck and the formatting are the pre-commit's alone: it formats the staged files
and stages the fix, and runs the typecheck (`lefthook.yml`, in this repo and in every
template), and no hook runs either while the agent works. `lntt sync` writes no `Stop`
hook and removes the typecheck hook a version up to 0.6.4 wrote, told by its status
message `lntt: typecheck`, with the project's other hooks left as they are (an event
left with no entry goes too; a `Stop` that was already empty stays, and one whose shape
Claude Code does not read makes the file invalid, which `lntt sync` refuses like any other
key it reads). `local.hooks` is not in the configuration schema:
`lntt validate` fails on it with a message that names the key, the release that removed
it (0.6.5) and what to do, as the
[removal rule](./lntt-command.md#gates-and-agent-tools-one-package-two-groups-one-compatibility-rule)
says; the same rule covers the Stop line a sync of 0.6.4 wrote, which runs `lntt hook
typecheck` until the project syncs again.

Every other hook is measured before it is adopted: what it costs in tokens and turns
against what it catches that the next gate (the pre-commit, `ci:local`, the review) would
catch later at a higher cost. None of the hooks measured pays for itself today (see the
discarded directions).

A mechanism of the plugin or a hook of `lntt` that cannot work never errors and never
blocks a turn: it says once per session what is missing and the command that fixes it,
after a fix by hand when `lntt sync` cannot read the file
(`packages/lntt/plugin/hooks/notices.mjs`). The band says it in the band, until the
first turn ends (`.claude/settings.json` not as `lntt sync` writes it); the titles under
the first block that finds it out (`lntt` not installed, an `lntt` with no `refs`, `gh` missing or
not logged in); a settings hook in a `systemMessage`, which Claude Code shows the
person.

### What a number means is shown on screen, not asked of the agent

In Claude Code the `lunette` plugin draws, under each block of a message that cites
issues or pull requests (`#N`, `repo#N` or `owner/repo#N`), a box of them: each with its
title and its URL (`packages/lntt/plugin/hooks/issue-titles.mjs`). The text of the message
is not touched. It is a `ui.render` hook on `AssistantMessage`, drawn with the elements of
the surface (`$.ui.resolve`), one tree for the terminal, desktop, vscode and mobile by
the engine's contract: it changes the screen only, and what the agent wrote and reads stays as it was.
The hook never waits for `lntt`: it draws the block as Claude Code does with the titles
the session knows, reads a block's text once it has stopped growing, and redraws the
blocks (`$.ui.invalidate`) when a lookup finds a title. A block drawn again, on a scroll,
asks `lntt refs` for nothing the session knows.

The rules below, the cache and the `gh` lookups are `lntt refs` (the rules and the
cache's text in `packages/lntt/src/refs/domain/refs.ts`, the lookups in
`packages/lntt/src/refs/app/resolve.ts`, gh and the cache's file in
`packages/lntt/src/refs/adapters/`), for the hook and for any agent: it reads a text and
prints, as JSON, each reference with where it sits, its title and URL, or why it has
none. The titles come from `gh`, cached for a day in the git directory
(`lntt-issue-titles.json`, with the session's repository, which holds while the git
remotes `gh` resolves it from read the same, kept as their sha256 since a URL may hold
a credential: a fork, `gh repo set-default` or a changed URL asks for it again;
concurrent calls merge, the newest entry of each key kept, and an entry lost in a race
is only asked again): `#N` (and `repo#N` naming the same repository) from the session's
repository as `gh repo view` names it, `owner/repo#N` from that repository. The hook
draws the block as Claude Code does and calls `lntt refs`, the project's
`node_modules/.bin/lntt`, else `lntt` on `PATH`. A block's text is read, with the whole
text on stdin, once it has stayed as it is for `SETTLE_MS` (`issue-titles-hook.js`); the
box under it shows the titles the session knows, and the block is drawn again when a
lookup finds one, so that a slow title shows without a message waiting for it. The
titles still missing are asked in `lntt refs` runs of at most `KEYS_PER_RUN` references,
side by side, so that one run fits `LNTT_TIMEOUT_MS` however many a block cites; the runs
of one lookup count as one failure at most. The text read is the block's markdown as
the transcript draws it (`e.props.text`). A block that grows is read again at its last
text, and the shorter texts it passed through are forgotten; a number touching the end
of the text waits one more `SETTLE_MS` (a complete block ending in a number shows its
title that much later), so that a pause cutting `#138` after `#1` looks up no wrong
issue.

- **Never a title from the wrong repository:** a message that cites another
  repository shows every bare `#N` after that as written. Any other `word#N` is no
  reference (`C#5`, `fix#12`, `starter#94` written in another repository's session);
  when the word could be a repository name (three characters or more, a letter
  first) it counts as another repository. Names are compared in lower case.
- **Shown as written:** code, a link's URL, `#0` (GitHub numbers from 1), a reference
  `gh` answers with HTTP 404 or 410 (a missing issue, or a repository the token cannot see), and one `gh` answers
  with an empty title or a URL that is not a plain `https` address.
- **Nothing for the session** after `FAILURES` failures in a row, a failure being a
  call of `lntt` that fails or finds no session repository (the runs of one lookup
  count as one call), and at once from an `lntt` with no `refs` (its usage,
  exit 2): the session then shows every number as written. A run fails when it cannot
  start, runs past `LNTT_TIMEOUT_MS` or answers no JSON with `mentions` and `refs`;
  it finds no repository when `gh repo view` fails or does not answer within
  `GH_TIMEOUT_MS` (`gh` missing, not logged in, no GitHub remote). Such a run shows
  the block as written, with no reference, not even a cached one, and the next lookup
  runs `lntt` again; a run that finds the repository starts the count again. A lookup
  that fails otherwise (past `GH_TIMEOUT_MS`, the network, a rate limit) is tried
  again. A `ref` from `lntt` that is not a lower-case `owner/repo#N` is ignored.
- **A title is anyone's text:** control, format and other invisible characters (line
  separators, variation selectors, the grapheme joiner) are dropped, and a URL is
  shown only when it is a plain `https` address, from `gh` or from the cache.

How a title is written is the `github-board` skill's.

### The issues a session cited are listed in a pane, opened on request

`/issues`, a command of the `lunette` plugin, opens a pane beside the chat
(`$.ui.open`, drawn by a `ui.render` hook on `Pane` for its id;
`packages/lntt/plugin/hooks/issues-pane.mjs`). The person's command opens it and the plugin
never does: a pane the person opens seats on the terminal at any width. It lists each issue
or pull request the session cited, the most recently cited first (a reference cited again
moves to the top; those of one block keep the order of its text): its number as the box
writes it, its title and its URL under it, drawn with the elements of the surface (`Box`,
`Text`), as the box is. The engine scrolls it.

It shows what the box under each block already learned and asks for nothing. The
issue-titles hook writes the references of a block that have a title into the plugin's
`$.state` (`lunette.cited`, `{ home, rows }`; the contract is
`packages/lntt/plugin/types/index.d.ts`, named in `plugin.json`) when the block is read and
again when a title arrives, and the pane draws from that value: a new citation or a title
found later appears in an open pane, and the list outlives a reload of the plugin.

- **What is listed:** the references of the assistant's blocks, those the box reads, that
  have a title. One with no title (`gh` does not know it, lookups are off, its title is
  still being asked) appears when its title does. A number touching the end of a block
  is listed with the same wait as its lookup. `KEPT` rows are kept, the oldest cited
  forgotten first.
- **Order:** each block is stamped when it is read, from the clock and always later than
  the block read before it, so a clock that stands still or goes back does not reorder
  them, and a reload starts from the clock's epoch time, above what was stored. A row
  already stored under a later stamp keeps it when an earlier block finds its title late.
- **Writes:** a value is read, changed and written with the version it was read at
  (`ifVersion`), again on what stands when another write landed first, `TRIES` times at
  most. A write that cannot be kept never reaches the box: it is drawn whatever the state
  does. A block that grew since it was read writes nothing.
- **Reading back:** a row is checked as a title from `lntt` is (a reference of the
  lower-case shape, a clean title, a plain `https` URL), and a value stored in another shape
  reads as an empty list.
- **Where a surface places no pane,** the command answers with the same list as text.
- **No state of the issue** (open, closed, merged) is shown: `lntt refs` gives a title and a
  URL (see the discarded directions).

## Consequences

### Positive

- One skill serves every project, and an upstream fix reaches every project that
  updates it.
- One install path and one version for every agent: a bump of `@lntt/lntt` updates the
  skills of Claude Code and of every other client, the plugin, and the `lntt` they call
  with them.
- A project's process is readable in one file of values and a few pages of prose, not
  scattered through skills, ADRs and instruction files.
- The operator profile follows its owner into every worktree and every agent that
  reads `.agents/`, and never lands in git.

### Negative / accepted risks

- The plugin needs `node_modules` in the main checkout: a fresh clone shows no band and
  no titles until the install, which the `SessionStart` hook runs, and the next session.
  A worktree whose `lntt` is newer or older than the main checkout's runs the main
  checkout's plugin against it; an output the plugin does not know is ignored.
- A cloud session adds no `directory` marketplace: it has the skills and the settings
  hooks, not the band or the titles.
- A project that upgrades `@lntt/lntt` and does not run `lntt sync` keeps the `Stop` line
  of 0.6.4 until it does: the line finds no `lntt hook` and says, once per session, to
  upgrade `@lntt/lntt`; the release notes of 0.6.5 say to run `lntt sync` instead.
- Claude Code keeps one registered `lunette` marketplace per machine: each Lunette
  project's session start points it at that project's path, and every session loads
  its own project's copy (observed with Claude Code 2.1.312 on 2026-10-28, two projects
  in one configuration).

- A `gh repo view` slower than `GH_TIMEOUT_MS` (a slow network) counts as a failed
  `lntt refs` call: `FAILURES` of them in a row turn the titles off for the session, and
  they come back only in a new session.
- Another repository's issue gets a title only when cited as `owner/repo#N`; a short
  `repo#N` from a session in another repository is shown as written.
- Prose with a word before `#` that could be a repository name (`issue#4`, `fix#12`)
  leaves every bare `#N` after it in that message as written: titles are lost where
  they would have been right, so that none is ever wrong.
- The titles on screen are Claude Code's and the plugin's alone: another agent, a
  session without `gh`, or one where an organization manages Claude Code (plugin
  hooks run only for plugins it lists) shows numbers as written.
  Another agent can resolve its references with `lntt refs` before writing, so its
  text carries the titles. A renamed issue shows its old title for up to a day, from
  the cache.
- The pane is the box's list kept for the session: the assistant's blocks, with a title. How
  desktop, vscode and mobile draw it is the engine's; only the terminal has been seen live.
- A block that holds a number starts one `lntt` process once its text has stayed as it is
  for `SETTLE_MS` (`lntt refs --cached`, with the whole block on stdin), and one more for
  each `KEYS_PER_RUN` titles still missing: the box appears under the block after the
  block is drawn, and a machine slow to start Node shows it later.
- Skills depend on `lntt`; a generated project needs it installed, which ties the
  template to a published `@lntt/lntt`.
- Reading the profile from the main checkout fails over to the home directory when the
  main checkout is gone; a profile kept only in a deleted clone is lost with it.
- The fixed list of areas is a contract between skills and projects: renaming an area
  means a coordinated change.
- OpenCode and Cursor read both skill directories, so each stub reaches them twice.
- A stub's guide needs the install: in a fresh clone the agent finds the skill, and
  `lntt guide` fails until `pnpm install` has run.
- Every skill load costs one command, the guide's, before the agent acts.
- Every `lntt` call an agent makes pays pnpm's start-up before `lntt`'s own, and fails
  where pnpm is not on `PATH`, which the project's install needs too.

### When to deviate (revisit triggers)

- The `.agents/` convention (agentsmd/agents.md#71) settles on a place for local or
  personal context: move the profile there.
- A process area's values stop fitting a schema (every project needs free text): that
  area's content belongs in its process description.
- Claude Code draws terminal hyperlinks (OSC 8) in a hook's display text: the number
  itself can link to its issue.
- Claude Code reads `.agents/skills/`: `lntt sync` stops writing `.claude/skills/`.
- Claude Code resolves a `directory` marketplace against the worktree, or cloud sessions
  add one: the plugin follows the worktree's `lntt` everywhere, and the display hooks
  stop needing the main checkout.
- A gate moves (the pre-commit stops running the typecheck or the formatter) or a
  Claude Code release changes what a hook costs: the discarded hooks below are measured
  again.
- mise's shims apply a directory's `[env]`, or the agents' shells activate mise in full:
  `_.path` is measured again as the way a bare `lntt` resolves.

## Discarded directions

- **The plugin from the starter's GitHub marketplace.** It updated at its own version
  string while a project's `lntt` is the version in its lockfile, so the hooks that call
  `lntt` drifted from it, and each machine installed it once by hand.
- **The plugin at the package root.** Claude Code would load the guides in `skills/` as
  plugin skills and `agents/block.md` as a subagent.
- **Command hooks in the plugin.** They would run the main checkout's `lntt` in every
  worktree and miss cloud sessions; a settings line has neither limit.
- **A typecheck at `Stop`, in the background.** `lntt hook typecheck` ran the project's
  typecheck at the end of every agent turn and woke the agent on a failure it had not
  reported yet, so the first real error reached it at once. The measure of October 2026,
  on the Claude Code transcripts of three Lunette projects (about 2,400 sessions, 1,381
  commits): it woke the agent 77 times, 66 of them in one project, where 65 rewakes
  changed nothing while the typecheck stayed red (203 model calls, 85k output tokens);
  waking only on a new failure removed that repetition and not the rest. A test written
  before the code does not typecheck on purpose, and the hook woke the agent for it (6
  times in a row for one issue on 2026-11-10); and every stop of every agent ran a
  whole-repo typecheck, a near-continuous `tsc` with several agents working at once. The
  pre-commit runs the same typecheck, so the hook only moved an error the commit finds a
  few minutes earlier, at a cost that outweighs it.
- **A format hook after `Write` and `Edit`.** The file changes under the agent while it
  works: a scripted replacement (python, sed) written against the text it last read
  missed its target after the formatter rewrote the file, twice in one pull request
  (once leaving duplicated code) and once in another. The measure of October 2026
  (2,040 runs, 281 file-changed notices, about 56k tokens) paid for formatting the
  agent would meet at the commit anyway, where the pre-commit formats the staged files
  and stages the fix. The hook is worth it only against the next gate, and the next
  gate does the same work without touching a file in use.
- **The hooks' commands fixed by Lunette (`pnpm typecheck`, Biome).** A project with
  another toolchain, or more than one, could not use them.
- **A reminder to triage after `gh issue create`.** A project with it and one with only
  the `github-board` skill left the same share of issues untriaged.
- **Starting a cloud session (the Node version, the local services).** No cloud session
  of a Lunette project to measure it on; it is measured when there is one.

- **Bare `lntt` in the skills, relying on mise's `_.path`.** Shims do not apply a
  directory's `[env]`, so a login shell that is not interactive does not get it; nor
  does a session started before `_.path` is in `mise.toml`, or a project or machine
  without mise.
- **A configuration key naming the runner, read with `lntt get`.** The agent cannot run
  `lntt get` before it knows how to invoke `lntt`.
- **Project values inside the skills, or in ADRs.** It is why the skills of two
  projects scaffolded from the same template diverged, and why ADRs mixed process with
  architecture.
- **Checking the references between lists on every load and in `lntt set`.** A typo
  on the board would fail every reader of the configuration (commitlint, `lntt ci`),
  and renaming a status option would take a value that is wrong in between.
- **Values in the frontmatter of each process description.** Seven files to read and
  validate instead of one, and no single schema.
- **Operator context in `~/.claude/CLAUDE.md`.** Read by one agent only, and it mixes
  every project into one file.
- **`CLAUDE.local.md`, or any untracked file in the working tree.** An untracked file
  exists only in the worktree where it was created; and a `CLAUDE.local.md` stops Claude
  Code from reading `AGENTS.md`.
- **A directory named after Lunette** (`.lunette/`). `.agents/` is the name agents
  already share.
- **The title beside each number, inserted into the streamed text.** A title goes at a
  position counted in the message so far, and the hook read that message delta by delta
  on screen: in live sessions three titles landed inside an earlier line (a backticked
  path, words), none after their numbers. The box under the block reads the
  whole text once and cannot misplace anything.
- **A `classic.MessageDisplay` hook that ends the message's last delta with the box.**
  Claude Code's built-in plugins sit before every plugin of a project and send the event
  past it: the hook was skipped at every message, with a notice of it, when this was
  found (#329). A `ui.render` hook on `AssistantMessage` runs beside them.
- **A `ui.render` hook that waits for `lntt` and the titles, as the `MessageDisplay` one
  did (a wait of up to 800 ms).** A hook that waits holds the drawing of the block, and a title slower
  than the wait showed one message late; drawing at once and redrawing when a title is
  found shows each title as soon as it is known.
- **The pane opened by the plugin at session start.** A pane opened unasked waits on a narrow
  terminal and takes the room of the transcript when it seats; a person who wants the list
  asks for it with `/issues`.
- **A variable of the hook's module holding the list.** A reload of the plugin starts the
  module over and the pane would open empty in a session that already cited issues; `$.state`
  outlives it.
- **The state of the issue (open, closed, merged) in the pane.** It takes `lntt refs` reading
  `state` and `pull_request.merged_at`, a field more in the cache and in its JSON, and a
  shorter life for that field than for the title: the cache would otherwise show an issue
  closed this morning as open.
- **The numbers the person typed in the pane too.** It takes a hook on the person's
  messages and a second read by `lntt refs`; the box, and so the pane, are about what
  the assistant wrote.
- **A second `lntt refs` run for the pane.** The box already asked for each title; the pane
  reads what it learned.
- **A rule in AGENTS.md that an agent writes each issue's title beside its number.**
  Agents given it broke it in three samples of four, always the same way: an opening
  line repeating the numbers the person used, before any title. The reader needs to see
  what a number is, whoever wrote it.
- **A `Stop` hook that blocks a message with a bare number until the agent fixes it.**
  The message is already on screen when `Stop` runs, so the correction arrives as a
  second message, and a turn is spent on it.
- **The number as a terminal hyperlink (OSC 8).** The sequence showed as written in a
  hook's display text when it was tried; a plain URL in the box is opened by the
  terminal (see the revisit triggers).
- **`repo#N` read as a repository of the session's owner.** A word before `#` is often
  no repository (`fix#12`, `jira#9`): each cost a lookup that failed, and a wrong owner
  gave a wrong title or none.
- **A list of words that are not repositories** (`issue`, `bug`, `task`). A closed list
  lets every other word through; a word that could be a name is treated as another
  repository instead.
- **The skills from the Claude Code plugin, and `npx skills add` for other agents.** Two
  install paths, and a plugin version beside the packages' one; the plugin keeps only
  the hooks, which a skill directory cannot carry (the `lntt review` band, the issue
  titles on screen).
- **Full copies of the skills, resynced at each bump.** Every bump of `@lntt/lntt` is
  also a diff of every guide, and a project that skips `lntt sync` runs skills of one
  version against an `lntt` of another.
- **`npx skills add` pinned to a git hash.** A second version to keep in step with the
  package's, outside the lockfile.
- **Stubs generated and git-ignored.** No diff ever, but a fresh clone or a cloud
  session does not know the skills exist until `pnpm install` runs.
- **Symlinks into `node_modules/@lntt/lntt`.** They dangle in a fresh clone until an
  install, and a checkout without `core.symlinks` (Windows) turns them into text files.
- **`npx skills experimental_sync` writing the stubs.** It installs the skills a
  dependency ships at `skills/` or `dist/skills/`: the guides, not stubs, unless the
  package shipped the stubs there and the guides elsewhere. It is marked experimental,
  keeps a lock file of its own, and the check that a stub is unedited would still be
  `lntt`'s.
