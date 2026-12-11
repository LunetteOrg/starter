// How the open candidate follows its base when the base moves: the decision, what came of it, and
// the comments that say it.

import { shortSha } from './automation-line.ts'
import type { CandidateConfig } from './candidate-config.ts'

// How the open candidate follows the base when the base moved: rebased when nobody
// stands on it, the base merged into it when pull requests are open into it, so their
// branches keep the candidate's commits. `behindBy` is the number of the base's commits
// the candidate lacks.
export function followDecision(
  config: CandidateConfig,
  { candidate, behindBy, prsInto }: { candidate: string | null; behindBy: number; prsInto: number[] },
): { path: 'none' | 'rebase' | 'merge'; reason: string } {
  if (candidate === null) return { path: 'none', reason: 'no candidate open' }
  if (behindBy === 0) return { path: 'none', reason: `${config.base} is an ancestor of ${candidate}` }
  if (prsInto.length === 0) {
    return { path: 'rebase', reason: `${config.base} moved and no pull request is open into ${candidate}: rebase` }
  }
  const prs = [...prsInto].sort((a, b) => a - b)
  return {
    path: 'merge',
    reason: `${config.base} moved and ${prs.map((n) => `#${n}`).join(', ')} ${prs.length === 1 ? 'is' : 'are'} open into ${candidate}: merge ${config.base} into it, no rewrite`,
  }
}

// What came of following the base.
export interface FollowResult {
  path: 'none' | 'rebase' | 'merge'
  reason: string
  // Nothing to do; no git in this run; the candidate or the base moved between the API
  // read and the fetch (the next run sees it); a conflict; a refused push; updated.
  outcome: 'none' | 'no-git' | 'moved-meanwhile' | 'conflict' | 'refused' | 'updated'
  // The candidate's new head, pushed (or, in a dry run, the one that would be).
  head?: string
  // The files in conflict.
  files?: string[]
}

// The markers that keep a rerun from repeating a comment: a conflict or a refusal once
// per base and candidate head, an update once per new head.
export function followMarker(base: string, oldHead: string): string {
  return `<!-- candidate:follow:${base}:${oldHead} -->`
}

export function followedMarker(newHead: string): string {
  return `<!-- candidate:followed:${newHead} -->`
}

// What the comments say of it: the candidate, the base's commit, the head it was read at.
export interface FollowFacts {
  candidate: string
  base: string
  oldHead: string
  path: 'rebase' | 'merge'
  prsInto: number[]
}

const followWhy = (facts: FollowFacts) =>
  facts.path === 'rebase'
    ? 'no pull request is open into it'
    : `${facts.prsInto.map((n) => `#${n}`).join(', ')} ${facts.prsInto.length === 1 ? 'is' : 'are'} open into it`

function manualSteps(config: CandidateConfig, { candidate }: FollowFacts): string[] {
  return [
    '```sh',
    'git fetch origin',
    `git switch ${candidate}`,
    `git merge origin/${config.base}   # or, with no pull request open into it: git rebase origin/${config.base}`,
    '# resolve the conflicts, then commit (or git rebase --continue)',
    'git push                  # after a rebase: git push --force-with-lease',
    '```',
  ]
}

export function followConflictComment(config: CandidateConfig, facts: FollowFacts, files: string[]): string {
  const step = facts.path === 'rebase' ? `the rebase on it` : `the merge of it`
  return [
    followMarker(facts.base, facts.oldHead),
    `\`${config.base}\` moved to \`${shortSha(facts.base)}\` and \`${facts.candidate}\` cannot follow it by itself: ${step} (${followWhy(facts)}) stops on a conflict in:`,
    '',
    ...files.map((file) => `- \`${file}\``),
    '',
    `Nothing was pushed: \`${facts.candidate}\` stays at \`${shortSha(facts.oldHead)}\`. An admin brings it up to date, as only the ruleset's bypass actors push to it directly (docs/process/delivery.md):`,
    '',
    ...manualSteps(config, facts),
  ].join('\n')
}

export function followRefusedComment(config: CandidateConfig, facts: FollowFacts, error: string): string {
  const done = facts.path === 'rebase' ? 'rebased on it' : `merged with it`
  return [
    followMarker(facts.base, facts.oldHead),
    `\`${config.base}\` moved to \`${shortSha(facts.base)}\`: \`${facts.candidate}\` was ${done} (${followWhy(facts)}), and the push was refused:`,
    '',
    `> ${error}`,
    '',
    `Nothing was pushed: \`${facts.candidate}\` stays at \`${shortSha(facts.oldHead)}\`. GitHub refuses a push of the app that changes a workflow file (it has no Workflows permission), and the lease refuses one when someone pushed to the candidate meanwhile. An admin brings it up to date, as only the ruleset's bypass actors push to it directly (docs/process/delivery.md):`,
    '',
    ...manualSteps(config, facts),
  ].join('\n')
}

export function followedComment(config: CandidateConfig, facts: FollowFacts, newHead: string): string {
  const what =
    facts.path === 'rebase'
      ? `\`${facts.candidate}\` was rebased on it, as ${followWhy(facts)}`
      : `it was merged into \`${facts.candidate}\`, as ${followWhy(facts)}: no commit of the candidate was rewritten`
  return [
    followedMarker(newHead),
    `\`${config.base}\` moved to \`${shortSha(facts.base)}\`: ${what}. Head: \`${shortSha(facts.oldHead)}\` → \`${shortSha(newHead)}\`.`,
    '',
    `The candidate's CI runs on the new head once the candidate is ready for review; a draft runs no cloud CI, so \`pnpm ci:local\` runs on it (docs/process/delivery.md).`,
  ].join('\n')
}

export function followedPrComment(config: CandidateConfig, facts: FollowFacts, newHead: string): string {
  return [
    followedMarker(newHead),
    `\`${config.base}\` moved to \`${shortSha(facts.base)}\` and was merged into \`${facts.candidate}\`, the base of this pull request (\`${shortSha(facts.oldHead)}\` → \`${shortSha(newHead)}\`). This branch follows with a merge or a rebase of \`${facts.candidate}\` of its own: \`git fetch origin\`, then \`git merge origin/${facts.candidate}\` (or \`git rebase origin/${facts.candidate}\` and \`git push --force-with-lease\`).`,
  ].join('\n')
}
