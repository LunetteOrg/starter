---
status: accepted
date: 2026-11-10
tags: [lntt, tests, review]
---

# `lntt check tests`: the test levels, and a review round that runs no test

## Context

The `tests` lens of `lntt review` judges tests by reading them. Part of that is
computable: which level a test file sits at, whether it opens what its level needs, a
forgotten `.only`, which tests run a changed line. A suite can be fully green and hide an
inverted flag, an id dropped from a call to a vendor or a guard removed: a test that
would still pass with its line wrong. A run of the tests costs the files that import the
changed one, minutes each where the tests spawn processes, and work runs in parallel:
several worktrees on one machine, each with its own review rounds.

## Decision

`tests` is an area of [`lntt check`](./lntt-command.md), the one the `tests` lens reads
([review agents](./review-agents.md)). A test is accepted when it fails for the right
reason, and sits at the lowest level where its assertion can; that is judged by reading.

- **The levels are configuration.** `tests.levels` lists them lowest first: `name`,
  `files` (globs) and `exclude`, `environment` (reported), `harness` (identifiers a
  file at that level must open: `tx`, `withTestDb`), and the commands that run them
  (`run`, `coverage`, `cwd`, `timeoutSeconds`). `tests.rules` lists the
  patterns the project forbids, each with the `anchor` of its record and, when its own
  suite already asserts the pattern, `assertedBy`, which cites that test instead of
  checking again. `tests.ignore` takes out files named like tests that are not, and
  `tests.assertions` names functions that fail a test by throwing.
- **The checks.**
  - `levels`: every test file (`*.test.*`, `*.spec.*`, or a level's `files`) matches
    exactly one level, and a file that does not open its level's harness fails. The
    pyramid per level, what the diff adds to each, and the jsdom tests that stub a Web
    API are `INFO`: never a threshold.
  - `focus`: `.only`, a new `.skip` or todo, a test with no assertion. A skip decided
    while the test runs, `t.skip('<reason>')` with a string or template literal that
    opens with text saying why (a provider's usage limit left the call with nothing to
    prove), is allowed: it shows as skipped, with its reason. A bare `t.skip()`, an empty reason, one that is not a
    literal or a template opening with a placeholder still fails.
  - `rules`: the lines that match a rule; a rule asserted by the suite is cited. A rule
    whose `anchor` names a record that is not there, or a heading the record does not
    have, fails. Headings resolve as GitHub's slugs do, over CommonMark's blocks: a
    heading is indented by up to three spaces, a repeated heading is numbered `-1`,
    `-2`, and a fence closes on a bare run of the same character at least as long as
    its opening, so fenced lines are no heading.
  - `touched` (needs `--base`): the lines the diff changes and the tests that run them,
    from the `coverage` of the test files that import the changed file, or from imports
    alone when a level has no `coverage`. A review round asks for no coverage
    (`coverage: false` in the options it passes) and gets the tests from imports alone:
    the message says `coverage not run` for a level that has `coverage`, and `no coverage
    for their level` for one that has none; `lntt check tests touched` run by hand keeps
    coverage where a level has it, and a run past its level's `timeoutSeconds` leaves the
    tests to the imports too, the message naming its file and that limit. Coverage says which tests to run and which lines no
    test reaches; it is not an acceptance criterion. Coverage of the project belongs to
    a periodic check of the whole project (#311), not to a review round or a pull
    request.
- **Coverage runs in a scratch git worktree** of the head, with the uncommitted files laid
  over it and the dependencies shared, removed when the run ends, on SIGINT and on SIGTERM
  too (exit 130 for both: the scratch worktree and the test files' process groups are
  resources of the command's scope, released by an interrupt as by any ending,
  [Effect in `lntt`](./effect-in-lntt.md)): the working tree is never written. Each test
  file runs in a command of its own, its level's `coverage`, for at most the level's
  `timeoutSeconds` (default 120). A run starts by pruning the registrations of scratch
  worktrees whose folder is gone.
- **A review round runs no test.** It reads the static checks of `lntt check`, which the `Checks`
  port runs with `coverage: false` (`packages/lntt/src/check/app/lenses.ts`), and the `tests` lens
  judges by reading. A test the reviewer suspects would still pass with
  the line wrong is a note that says, in words, which change to the line no test would
  catch; no finding is confirmed or refuted by a run. The brief asks for the changes
  that matter (a polarity flipped, an argument dropped, a guard or early return removed,
  the optimistic constant returned, the call removed), wiring before units.
- **The rule holds in every Lunette project.** It is decided here and reaches a project
  with `lntt`: the `tests` area and the `tests` lens. A project chooses its levels and
  the commands that run them, not whether the rule applies.
- **What stays with the model:** whether a test is at the lowest level that can fail for
  the right reason, whether a jsdom test drives a stub, an expected value copied from
  the output instead of the contract, and which change to a line a test would miss.

## Consequences

### Positive

- A level mismatch, a `.only` or a forbidden pattern is found the same way every round,
  by a cheap check.
- A review round starts no test process: rounds in parallel worktrees do not load the
  machine with test runs, and a project whose tests spawn processes can be reviewed on
  the machine that runs them.
- The levels of a project (pelion's, wai's) fit one table, which also tells a new
  contributor where a test goes.

### Negative / accepted risks

- A test that would still pass with its line wrong is found by reading only; a note the
  lens leaves is a doubt the pull request carries until the author answers it.
- A coverage run killed by SIGKILL, or a machine that stops, leaves its scratch worktree
  registered under the system's temp folder; the working tree is untouched, and the next
  run prunes a registration whose folder is gone. A timeout stops the process group of
  the test file.
- A run-time `t.skip('<reason>')` passes `focus` whatever the condition that reaches it,
  so a test that skips on a condition always true is seen only as skipped in the report;
  the reason written beside the call is what a reviewer reads.
- Each scratch worktree copies the links of `node_modules`; a project whose tests need
  built output that is not committed gets no coverage for them.

### When to deviate (revisit triggers)

- Notes of the `tests` lens that turn out to be real gaps are frequent and slip through:
  a tool that proves them by a run comes back, redesigned, where the load does not fall
  on the author's machine.
- Notes of the `tests` lens are rarely real gaps: tighten the brief.

## Discarded directions

- **The rule as a per-project choice.** A green suite that hides a silent defect is a
  risk of every project, and the tools that apply the rule ship with `lntt` in all of
  them; a choice per project would leave the skill and the lens applying a rule the
  project's records do not state.
- **The rule in a template's testing record.** It would reach only the projects
  scaffolded from that template, and none that adopts `lntt` later; the rule governs the
  checks `lntt` runs, so it is filed with them.
- **A review round that runs the changes the tests reviewer proposes.** One run covers
  every test file that imports the changed one, minutes each where the tests spawn
  processes; rounds in parallel worktrees, each running its own, saturated the machine
  that runs them.
- **A mutation run by hand (`lntt check tests mutate` and the `mutation-check` skill).**
  It applied a reviewer's proposed change in a scratch worktree and ran the test files
  the author named. No project used it; it comes back, redesigned, when one needs it.
- **Coverage for `touched` in a review round.** It runs every test file of a level with
  `coverage` on a scratch copy of the head, every round, to place lines that the imports
  already tie to their tests.
- **A mutation required for every test that guards a line,** reported in the pull
  request body. It runs tests a reading already accepts, on every change; which line a
  test guards is a judgement, and a count of mutations per test file would pass on a
  mutation of the wrong line and fail on a helper that guards nothing.
- **Automated mutation testing (Stryker and similar).** Every mutant reruns the whole
  suite, the score weighs every line alike, and the useful changes are few and chosen
  by whoever knows what the line guards.
- **Running coverage in the working tree.** An interrupt or a crash in the middle of a
  run would leave what the tests wrote there; the scratch worktree cannot.
- **A second process that removes the scratch once `lntt` has ended.** `lntt` handles
  SIGINT and SIGTERM itself; only SIGKILL or a power cut leaves a scratch behind, and a
  watcher for that adds a platform dependency (`kill -0`, a fractional `sleep`), a race
  with the tests still writing, and its own tests, for a leftover folder in the temp
  directory that the next run prunes.
- **A `test-levels` guard in `@lntt/test-utils`**, an architecture test that every
  `.test` file opens an integration harness, as pelion's does. The `levels` check
  decides the same from `tests.levels`, with the harness per level in configuration
  instead of a regular expression in a spec, in every project that runs `lntt check`.
- **Coverage as an acceptance criterion.** A line run is not a line checked; coverage
  only names the tests to run.
- **A run-time skip reported as a diagnostic (`t.diagnostic` and `return`).** The test
  would end green while it proved nothing, which is what `focus` exists to stop; the
  reasoned `t.skip` keeps the skip visible in every reporter.
