// The CiProcesses port: the processes the ci:local lock judges.

import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'

export class CiProcesses extends Context.Service<
  CiProcesses,
  {
    // This process, for the lock's record.
    readonly self: number
    readonly host: string
    readonly alive: (pid: number) => Effect.Effect<boolean>
    // Whether a process group still has a member.
    readonly groupAlive: (group: number) => Effect.Effect<boolean>
  }
>()('@lntt/lntt/ci/CiProcesses') {}
