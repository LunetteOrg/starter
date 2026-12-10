// CiProcessesNode: the CiProcesses port through process.kill, which sends nothing with signal 0.
// The host's name is read at the edge (../live.ts).

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { CiProcesses } from '../ports/ci-processes.ts'

// Whether a process is running: EPERM is a process of another user.
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export const CiProcessesNode = (host: string) =>
  Layer.succeed(CiProcesses)(
    CiProcesses.of({
      self: process.pid,
      host,
      alive: (pid) => Effect.sync(() => alive(pid)),
      groupAlive: (group) => Effect.sync(() => alive(-group)),
    }),
  )
