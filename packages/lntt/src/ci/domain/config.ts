// The `ci.local` section of .agents/config.*, from the configuration's data. Without it: nothing
// cloud-only, no fake values, the built-in actions only, a machine-wide lock, 30 minutes per step.

import type { LockScope } from './lock.ts'

export type ActionMapping = { run: string } | { skip: string }

export interface CiConfig {
  cloudOnly: Record<string, string>
  fake: { secrets: Record<string, string>; vars: Record<string, string> }
  actions: Record<string, ActionMapping>
  // Who a run queues behind: every run on the machine, or the runs of this repository.
  lock: LockScope
  // How long one step may run before it is stopped.
  timeoutMinutes: number
}

interface Section {
  local?: {
    cloudOnly?: Record<string, string>
    fake?: { secrets?: Record<string, string>; vars?: Record<string, string> }
    actions?: Record<string, ActionMapping>
    lock?: LockScope
    timeoutMinutes?: number
  }
}

export function emptyConfig(): CiConfig {
  return { cloudOnly: {}, fake: { secrets: {}, vars: {} }, actions: {}, lock: 'machine', timeoutMinutes: 30 }
}

// The ci.local section of the configuration's data, with its defaults.
export function ciConfigOf(config: Record<string, unknown>): CiConfig {
  const local = (config.ci as Section | undefined)?.local ?? {}
  return {
    cloudOnly: local.cloudOnly ?? {},
    fake: { secrets: local.fake?.secrets ?? {}, vars: local.fake?.vars ?? {} },
    actions: local.actions ?? {},
    lock: local.lock ?? 'machine',
    timeoutMinutes: local.timeoutMinutes ?? 30,
  }
}
