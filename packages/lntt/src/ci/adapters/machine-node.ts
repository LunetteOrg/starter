// MachineNode: the Machine port, its containers as `docker ps` lists them. The load average, the
// cores and the Node version are read at the edge (../live.ts).

import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import { ChildProcessSpawner } from 'effect/process'
import * as Stream from 'effect/Stream'
import { start } from '../../platform/process.ts'
import { Machine } from '../ports/machine.ts'

const text = <E>(stream: Stream.Stream<Uint8Array, E>) => Stream.mkString(Stream.decodeText(stream))

// How many containers `docker ps` lists with `filter`, or null when Docker does not answer within
// three seconds.
const containers = (...filter: string[]) =>
  Effect.scoped(
    Effect.gen(function* () {
      const docker = yield* start('docker', ['ps', '-q', ...filter], {
        stdin: 'ignore',
        stderr: 'ignore',
        killSignal: 'SIGKILL',
      })
      const [out, code] = yield* Effect.all([text(docker.stdout), docker.exitCode], { concurrency: 'unbounded' })
      return code === 0 ? out.split('\n').filter((line) => line !== '').length : null
    }),
  ).pipe(
    Effect.timeoutOption(Duration.seconds(3)),
    Effect.map(Option.getOrNull),
    Effect.orElseSucceed(() => null),
  )

export const MachineNode = (host: { load: () => readonly number[]; cores: number; node: string }) =>
  Layer.effect(Machine)(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      return Machine.of({
        load: Effect.sync(host.load),
        cores: host.cores,
        node: host.node,
        containers: Effect.all(
          { all: containers(), testcontainers: containers('--filter', 'label=org.testcontainers=true') },
          { concurrency: 'unbounded' },
        ).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner)),
      })
    }),
  )
