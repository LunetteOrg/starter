// How a command of `lntt review` ends: its exit code, a usage error, a failure; and the layers every one
// of them runs on.

import * as Console from 'effect/Console'
import * as Context from 'effect/Context'
import * as CliError from 'effect/cli/CliError'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { Checks } from '../../check/ports/checks.ts'
import type { ProjectConfig } from '../../config/ports/project-config.ts'
import type { CheckedOut } from '../../messages/ports/checked-out.ts'
import type { Mailbox } from '../../messages/ports/mailbox.ts'
import type { LockFiles, Pids } from '../../worktree/ports/lock-files.ts'
import type { ReviewOutcome } from '../domain/outcome.ts'
import type { Agents } from '../ports/agents.ts'
import type { FollowUpIssues } from '../ports/follow-up-issues.ts'
import type { KeepAwake } from '../ports/keep-awake.ts'
import type { Ledger } from '../ports/ledger.ts'
import type { PromptTexts } from '../ports/prompt-texts.ts'
import type { ReviewedBranch } from '../ports/reviewed-branch.ts'
import type { ReviewedTree } from '../ports/reviewed-tree.ts'
import type { RoundProgress } from '../ports/round-progress.ts'
import type { Subagents } from '../ports/subagents.ts'

export type ReviewPorts =
  | Agents
  | CheckedOut
  | Checks
  | FollowUpIssues
  | KeepAwake
  | Ledger
  | LockFiles
  | Mailbox
  | Pids
  | ProjectConfig
  | PromptTexts
  | ReviewedBranch
  | ReviewedTree
  | RoundProgress
  | Subagents

// The layers the commands run on: by default the live ones, loaded when a handler runs; a spec gives the
// memory adapters.
export const ReviewLayer = Context.Reference<Layer.Layer<ReviewPorts>>('@lntt/lntt/review/cli/ReviewLayer', {
  defaultValue: () =>
    // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
    Layer.unwrap(Effect.promise(() => import('../live.ts')).pipe(Effect.map((live) => live.ReviewLive))),
})

// A command that ran and leaves something to do, or failed: its exit code, and what it has not printed
// yet.
export class ReviewEnded extends Data.TaggedError('ReviewEnded')<{ message: string; exitCode: number }> {}

// 0: nothing to act on. 1: a finding open, or a failure. 3: the limit. 4: no round on the branch.
export const EXIT_CODES: Record<ReviewOutcome, number> = { clean: 0, open: 1, limit: 3, 'no round': 4 }

export const ended = (outcome: ReviewOutcome): Effect.Effect<void, ReviewEnded> =>
  outcome === 'clean' ? Effect.void : Effect.fail(new ReviewEnded({ message: '', exitCode: EXIT_CODES[outcome] }))

// The failure of a command that reported it itself, its `error:` line already out; exit 1.
export const alreadySaid = () => new ReviewEnded({ message: '', exitCode: 1 })

// Any other failure: one line after `error:`, which the review skill watches for; exit 1.
export const failure = (error: { readonly message: string }) =>
  new ReviewEnded({ message: `lntt review: error: ${error.message}`, exitCode: 1 })

// A usage error a command finds itself: one line on stderr, exit 2 (effect/cli prints only its parser's).
export const usageError = (message: string): Effect.Effect<never, CliError.CliError> =>
  Effect.andThen(Console.error(`lntt review: ${message}`), Effect.fail(new CliError.ValidationError({ message })))
