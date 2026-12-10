// The areas of lntt check that read back what `lntt sync` writes, through sync's use cases. What
// they cannot read is lntt check's failure.

import * as Effect from 'effect/Effect'
import { agentsBlockHeld, installedSkills, settingsOf, workflowLines } from '../../sync/app/read.ts'
import type { SyncFailed } from '../../sync/ports/shipped.ts'
import { agentsMdResults, pluginResults, skillsResults, workflowsResults } from '../domain/synced.ts'
import { CheckFailed } from '../ports/project-tree.ts'

export const synced = <A, R>(read: Effect.Effect<A, SyncFailed, R>) =>
  read.pipe(Effect.mapError((error) => new CheckFailed({ message: error.message.replace(/^error: /, '') })))

export const agentsMdArea = (root: string) => Effect.map(synced(agentsBlockHeld(root)), agentsMdResults)

export const skillsArea = (root: string) => Effect.map(synced(installedSkills(root)), skillsResults)

export const pluginArea = (root: string) => Effect.map(synced(settingsOf(root)), pluginResults)

export const workflowsArea = (root: string, data: Record<string, unknown>) =>
  Effect.map(synced(workflowLines(root, data)), workflowsResults)
