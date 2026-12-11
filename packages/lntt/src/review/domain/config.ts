// delivery.review as a round reads it: the lenses and their agents, the verifiers, the limits.

import * as Data from 'effect/Data'
import * as Result from 'effect/Result'
import { matchesGlob } from '../../check/domain/glob.ts'
import { reviewRounds } from '../../config/domain/review-rounds.ts'
import type { HeadlessAgent as Agent } from './agent.ts'
import type { Severity } from './finding.ts'

export interface ReviewLens {
  with: Agent[]
  // A brief in the repository, for a lens the package does not ship; null for its own.
  brief: string | null
  // The lens runs only when the diff touches one of these globs; empty: always.
  paths: string[]
}

export interface ReviewConfig {
  reviewers: Record<string, ReviewLens>
  verify: { with: Agent[]; severities: Severity[] } | null
  timeoutMinutes: number
  // Agents of one provider running at once.
  perProvider: number
  // How long optional agents may go on once the others have answered.
  optionalGraceMinutes: number
  // How long a whole round may take before every agent still running is stopped.
  roundTimeoutMinutes: number
  // The rounds a branch may take before lntt review stops and the person decides.
  maxRounds: number
  // The rounds in which a warning blocks: the author's word alone does not end it. From the next
  // one only a blocker does.
  warningRounds: number
}

// A lens of the project with no brief: lntt ships none of that name.
export class LensWithoutBrief extends Data.TaggedError('LensWithoutBrief')<{ lens: string }> {
  get message() {
    return `delivery.review.reviewers.${this.lens} needs a brief: no lens ${this.lens} ships`
  }
}

export const TEST_PATHS = ['**/*.test.*', '**/*.spec.*', '**/test/**', '**/tests/**', '**/__tests__/**']

// The rounds' defaults are config's, whose `lntt validate` reads them too.
const DEFAULT: Omit<ReviewConfig, 'maxRounds' | 'warningRounds'> = {
  reviewers: {
    decisions: { with: [{ kind: 'claude', model: 'haiku' }], brief: null, paths: [] },
    code: { with: [{ kind: 'claude', model: 'sonnet' }], brief: null, paths: [] },
    tests: { with: [{ kind: 'claude', model: 'sonnet' }], brief: null, paths: TEST_PATHS },
  },
  verify: { with: [{ kind: 'claude', model: 'sonnet' }], severities: ['blocker', 'warning'] },
  timeoutMinutes: 20,
  perProvider: 4,
  optionalGraceMinutes: 2,
  roundTimeoutMinutes: 60,
}

interface RawLens {
  with?: Agent[]
  brief?: string
  paths?: string[]
}

interface RawReview {
  reviewers?: Record<string, RawLens>
  verify?: false | { with?: Agent[]; severities?: Severity[] }
  timeoutMinutes?: number
  perProvider?: number
  optionalGraceMinutes?: number
  roundTimeoutMinutes?: number
}

// delivery.review over the defaults, lens by lens. A lens with no agents is off.
export function reviewConfig(data: Record<string, unknown>): Result.Result<ReviewConfig, LensWithoutBrief> {
  const raw = ((data.delivery as { review?: RawReview } | undefined)?.review ?? {}) as RawReview
  const reviewers: Record<string, ReviewLens> = { ...DEFAULT.reviewers }
  for (const [name, lens] of Object.entries(raw.reviewers ?? {})) {
    const base = DEFAULT.reviewers[name]
    if (!base && !lens.brief) return Result.fail(new LensWithoutBrief({ lens: name }))
    const merged: ReviewLens = {
      with: lens.with ?? base?.with ?? [],
      brief: lens.brief ?? base?.brief ?? null,
      paths: lens.paths ?? base?.paths ?? [],
    }
    if (merged.with.length === 0) delete reviewers[name]
    else reviewers[name] = merged
  }
  const verify =
    raw.verify === false
      ? null
      : {
          with: raw.verify?.with ?? (DEFAULT.verify?.with as Agent[]),
          severities: raw.verify?.severities ?? (DEFAULT.verify?.severities as Severity[]),
        }
  return Result.succeed({
    reviewers,
    verify,
    timeoutMinutes: raw.timeoutMinutes ?? DEFAULT.timeoutMinutes,
    perProvider: raw.perProvider ?? DEFAULT.perProvider,
    optionalGraceMinutes: raw.optionalGraceMinutes ?? DEFAULT.optionalGraceMinutes,
    roundTimeoutMinutes: raw.roundTimeoutMinutes ?? DEFAULT.roundTimeoutMinutes,
    ...reviewRounds(data),
  })
}

export function lensApplies(lens: ReviewLens, files: string[]): boolean {
  return lens.paths.length === 0 || files.some((file) => lens.paths.some((glob) => matchesGlob(file, glob)))
}
