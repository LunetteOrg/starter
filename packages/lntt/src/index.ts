// The library API of @lntt/lntt: plain functions, and Promise ones for what runs on Effect, so a
// script that imports it writes no Effect (docs/adr/effect-in-lntt.md#the-edge-the-library-and-the-plain-logic).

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
export { getConfigValue, getValue, type Loaded, type Phase, projectPhase } from './config/domain/project.ts'
export { reviewWarnings } from './config/domain/review-rounds.ts'
export type { Host } from './host.ts'
export {
  type Ask,
  type AskOptions,
  askAll,
  headlessInvocation,
  parseReply,
  reviewConfig,
  runRound,
} from './lib/review.ts'
export {
  entry,
  type Mention,
  mentions,
  type Refs,
  type RefsRun,
  type Resolved,
  type Why,
} from './refs/domain/refs.ts'
export type { Invocation } from './review/adapters/agent-cli.ts'
export type { Spawn } from './review/adapters/agents-spawn.ts'
export {
  type AgentAnswer as Answer,
  type AgentQuestion as Question,
  type AgentReply as Reply,
  agentLabel,
  type HeadlessAgent,
  providerOf,
  timerMs,
} from './review/domain/agent.ts'
export { lensApplies, type ReviewConfig, type ReviewLens as Lens, TEST_PATHS } from './review/domain/config.ts'
export { type ReviewCost, type RoundCost, reviewCost } from './review/domain/cost.ts'
export { roundClean } from './review/domain/endings.ts'
export { type Finding, type FoundFinding as Found, mergeFindings, type Severity } from './review/domain/finding.ts'
export {
  type ClosedFinding as Closed,
  type ClosedLedger as Ledger,
  closedEntry,
  closeRound,
  repeats,
} from './review/domain/ledger.ts'
export { isNoFindings, parseFindings, unreadableFindings } from './review/domain/reviewer-reply.ts'
export { type RoundRange as Range, type RoundResult, reviewedAfter } from './review/domain/round.ts'
export { type ReviewState, roundCosts, roundLimit, roundRange } from './review/domain/state.ts'
export { touchedLines } from './review/domain/touched-lines.ts'
export {
  type CheckedFinding as Checked,
  parseOutcome,
  parseWithdrawal,
  verdict,
  verifiersFor,
} from './review/domain/verdict.ts'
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
