// delivery.review for the specs of a review: the configuration it reads as, or the spec's failure.

import * as Result from 'effect/Result'
import { type ReviewConfig, reviewConfig as read } from '../review/domain/config.ts'

export const reviewConfig = (data: Record<string, unknown>): ReviewConfig => Result.getOrThrow(read(data))
