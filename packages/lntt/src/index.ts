// The library API of @lntt/lntt: plain functions, and Promise ones for what runs on Effect, so a
// script that imports it needs no Effect (docs/adr/effect-in-lntt.md#the-edge-the-library-and-the-plain-logic).

import type { Refs, RefsRun } from './refs/domain/refs.ts'

export {
  type BranchRules,
  branchName,
  branchRules,
  type Check,
  checkBranch,
  fromToolName,
  slugify,
  typeFor,
} from './branch/domain/convention.ts'
export { commitlintConfig } from './commitlint.ts'
export { ConfigError, type Format, type Located, NoConfigError } from './config/domain/files.ts'
export type { Operator } from './config/domain/operator.ts'
export { getConfigValue, getValue, type Loaded, projectPhase } from './config/domain/project.ts'
export {
  type Answer,
  type AskOptions,
  askAll,
  type HeadlessAgent,
  headlessInvocation,
  type Invocation,
  parseReply,
  providerOf,
  type Question,
  type Reply,
  type Spawn,
  timerMs,
} from './headless.ts'
export type { Host } from './host.ts'
export {
  entry,
  type Mention,
  mentions,
  type Refs,
  type RefsRun,
  type Resolved,
  type Why,
} from './refs/domain/refs.ts'
export {
  type Ask,
  agentLabel,
  type Checked,
  type Closed,
  closedEntry,
  closeRound,
  type Finding,
  type Found,
  isNoFindings,
  type Ledger,
  type Lens,
  lensApplies,
  mergeFindings,
  type Phase,
  parseFindings,
  parseOutcome,
  parseWithdrawal,
  type Range,
  type ReviewConfig,
  type ReviewCost,
  type ReviewState,
  type RoundCost,
  type RoundResult,
  repeats,
  reviewConfig,
  reviewCost,
  reviewedAfter,
  reviewWarnings,
  roundClean,
  roundCosts,
  roundLimit,
  roundRange,
  runRound,
  type Severity,
  TEST_PATHS,
  touchedLines,
  unreadableFindings,
  verdict,
  verifiersFor,
} from './review.ts'
export { INSTALL_HOOK, MARKETPLACE, PLUGIN, SETTINGS, type SettingsEntry } from './sync/domain/claude-settings.ts'
export { type InstalledSkill, SKILL_DIRS } from './sync/domain/skills.ts'
export {
  type Agent,
  agentArgs,
  shellLaunch,
  toolFailure,
  type WorktreeHost,
  worktreeHost,
} from './worktree/domain/agent.ts'
export type { BriefValues } from './worktree/domain/brief.ts'
export type { Start, Started } from './worktree/domain/start.ts'

// The references of a text with their titles, the Promise form of `lntt refs`'s use case
// (src/refs/app/resolve.ts) for a script: git and gh run through `run`, the cache is a file on this
// machine, `now` the clock. It loads Effect when called.
export async function resolveRefs(
  text: string,
  { run, now, cached = false }: { run: RefsRun; now: () => number; cached?: boolean },
): Promise<Refs> {
  const [Effect, { findRefs }, { refsOverRun }] = await Promise.all([
    import('effect/Effect'),
    import('./refs/app/resolve.ts'),
    import('./refs/live.ts'),
  ])
  return Effect.runPromise(findRefs(text, { cached, now: Effect.sync(now) }).pipe(Effect.provide(refsOverRun(run))))
}
