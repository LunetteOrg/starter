// How many rounds of a review a branch may take, and in how many a warning blocks
// (delivery.review.maxRounds and warningRounds): what `lntt validate` warns of and a round reads.

import { MAX_ROUNDS, WARNING_ROUNDS } from './defaults.ts'

export interface ReviewRounds {
  maxRounds: number
  warningRounds: number
}

export function reviewRounds(data: Record<string, unknown>): ReviewRounds {
  const raw = (data.delivery as { review?: Partial<ReviewRounds> } | undefined)?.review
  return { maxRounds: raw?.maxRounds ?? MAX_ROUNDS, warningRounds: raw?.warningRounds ?? WARNING_ROUNDS }
}

// What the schema cannot say of delivery.review, since it compares two keys: a
// configuration that validates and still does not do what it reads as.
export function reviewWarnings({ maxRounds, warningRounds }: ReviewRounds): string[] {
  return warningRounds >= maxRounds
    ? [
        `delivery.review.warningRounds (${warningRounds}) is not below delivery.review.maxRounds (${maxRounds}): no round blocks on blockers only`,
      ]
    : []
}
