import { assert, describe, it } from '@effect/vitest'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import { ChildProcessSpawner } from 'effect/process'
import * as TestClock from 'effect/testing/TestClock'
import { memorySpawner, type Said } from '../../testing/spawner.ts'
import { Machine } from '../ports/machine.ts'
import { MachineNode } from './machine-node.ts'

const host = { load: () => [1.25, 2, 3.04], cores: 8, node: 'v24.0.0' }

const containers = (spawner: Layer.Layer<ChildProcessSpawner.ChildProcessSpawner>) =>
  Effect.flatMap(Machine, (machine) => machine.containers).pipe(
    Effect.provide(MachineNode(host).pipe(Layer.provide(spawner))),
  )

describe('MachineNode', () => {
  it.effect('the load is read at each call; the cores and the Node version are the host’s', () => {
    let load = [1, 1, 1]
    return Effect.gen(function* () {
      const machine = yield* Machine
      assert.deepStrictEqual([machine.cores, machine.node], [8, 'v24.0.0'])
      assert.deepStrictEqual(yield* machine.load, [1, 1, 1])
      load = [2, 2, 2]
      assert.deepStrictEqual(yield* machine.load, [2, 2, 2])
    }).pipe(
      Effect.provide(
        MachineNode({ ...host, load: () => load }).pipe(Layer.provide(memorySpawner(() => 'missing').layer)),
      ),
    )
  })

  it.effect('the containers running and the Testcontainers among them; null for what Docker does not answer', () =>
    Effect.gen(function* () {
      const answering = (testcontainers: Said) =>
        memorySpawner((_command, args) => (args.includes('--filter') ? testcontainers : { out: 'a\nb\nc\n' }))
      const docker = answering({ out: 't\n' })
      assert.deepStrictEqual(yield* containers(docker.layer), { all: 3, testcontainers: 1 })
      assert.sameDeepMembers(
        docker.asked.map(({ command, args }) => [command, ...args]),
        [
          ['docker', 'ps', '-q'],
          ['docker', 'ps', '-q', '--filter', 'label=org.testcontainers=true'],
        ],
      )
      assert.deepStrictEqual(yield* containers(answering({ code: 1 }).layer), { all: 3, testcontainers: null })
      assert.deepStrictEqual(yield* containers(memorySpawner(() => 'missing').layer), {
        all: null,
        testcontainers: null,
      })
    }),
  )

  it.effect('a Docker that does not answer within three seconds names no containers', () => {
    const hanging = Layer.succeed(ChildProcessSpawner.ChildProcessSpawner)(ChildProcessSpawner.make(() => Effect.never))
    return Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(containers(hanging))
      yield* TestClock.adjust(Duration.seconds(3))
      assert.deepStrictEqual(yield* Fiber.join(fiber), { all: null, testcontainers: null })
    })
  })
})
