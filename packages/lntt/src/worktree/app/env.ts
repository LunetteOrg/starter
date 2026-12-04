// `lntt env`: the environment of the workspace in the WorkingDir, its slot and its ports
// (../domain/env.ts), from the Workspace port and the project's `local.ports`.

import * as Effect from 'effect/Effect'
import { ProjectConfig } from '../../config/ports/project-config.ts'
import { envOf, localPorts } from '../domain/env.ts'
import { Workspace, WorkspaceFailed } from '../ports/workspace.ts'

export const workspaceEnv = Effect.gen(function* () {
  const slot = yield* (yield* Workspace).slot
  const ports = localPorts(yield* (yield* ProjectConfig).data)
  return yield* Effect.try({
    try: () => envOf(slot, ports),
    catch: (error) => new WorkspaceFailed({ message: error instanceof Error ? error.message : String(error) }),
  })
})
