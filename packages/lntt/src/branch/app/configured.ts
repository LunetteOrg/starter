// The branch rules of the project's configuration (none: the defaults); one that does not validate
// is a BranchFailed.

import * as Effect from 'effect/Effect'
import { ProjectConfig } from '../../config/ports/project-config.ts'
import { BranchFailed } from '../ports/checkout.ts'

export const configured = Effect.flatMap(ProjectConfig, (config) => config.data).pipe(
  Effect.mapError((error) => new BranchFailed({ message: error.message })),
)
