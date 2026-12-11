// The review area's live layers: its adapters on the machine.

import * as Layer from 'effect/Layer'
import { FsLive } from '../platform/fs.ts'
import { SpawnerLive } from '../platform/process.ts'
import { AgentsProcesses } from './adapters/agents-processes.ts'
import { PromptTextsPackage } from './adapters/prompt-texts-package.ts'

// The agents, and the spawner they run on, which the command uses too (caffeinate).
export const agentsLive = (env: Record<string, string | undefined>) =>
  AgentsProcesses(env).pipe(Layer.provideMerge(SpawnerLive))

export const PromptTextsLive = PromptTextsPackage.pipe(Layer.provide(FsLive))
