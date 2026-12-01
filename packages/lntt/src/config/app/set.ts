// `lntt set`: a dotted key set to a JSON value, every comment of the file kept; a value the schema
// rejects leaves the file as it was.

import * as Effect from 'effect/Effect'
import { ProjectConfig } from '../ports/project-config.ts'

export const setValue = (key: string, value: unknown) =>
  Effect.flatMap(ProjectConfig, (config) => config.set(key, value))
