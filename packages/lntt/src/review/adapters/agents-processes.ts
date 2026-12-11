// The agents on the machine: each one a child process in a process group of its own, released with
// its scope however its run ends (an answer, a failure, its timeout, an interrupt of the command):
// SIGTERM to the group, STOP_GRACE for it to go, then SIGKILL to the group. Effect's spawner does
// the signalling (killSignal, forceKillAfter); this adapter says what an agent is started with and
// what its ending means (docs/adr/effect-in-lntt.md).

import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { ChildProcessSpawner } from 'effect/process'
import * as Stream from 'effect/Stream'
import { start, which } from '../../platform/process.ts'
import { type HeadlessAgent as Agent, agentLabel } from '../domain/agent.ts'
import { AgentFailed, Agents } from '../ports/agents.ts'
import { headlessInvocation, type Invocation, parseReply, unmakeable } from './agent-cli.ts'
import { agentEnv } from './agent-env.ts'

// How long an agent has between SIGTERM and SIGKILL.
export const STOP_GRACE = Duration.seconds(5)

const text = <E>(stream: Stream.Stream<Uint8Array, E>) => Stream.mkString(Stream.decodeText(stream))

// One agent: the prompt on stdin, its stdout as the answer. The environment is the one given,
// without the host's hooks, and nothing else is inherited.
export const runAgent = (invocation: Invocation, options: { env: Record<string, string | undefined> }) =>
  Effect.scoped(
    Effect.gen(function* () {
      const agent = yield* start(invocation.command, invocation.args, {
        env: agentEnv(options.env, invocation.env),
        extendEnv: false,
        stdin: Stream.make(new TextEncoder().encode(invocation.stdin)),
        killSignal: 'SIGTERM',
        forceKillAfter: STOP_GRACE,
      })
      const [out, err, code] = yield* Effect.all([text(agent.stdout), text(agent.stderr), agent.exitCode], {
        concurrency: 'unbounded',
      })
      if (code !== 0) {
        const output = (err.trim() || out.trim()).split('\n').slice(-3).join(' ')
        return yield* new AgentFailed({ message: `${invocation.command} exited ${code}: ${output}` })
      }
      return out
    }),
  ).pipe(Effect.catchTag('PlatformError', (error) => Effect.fail(new AgentFailed({ message: error.message }))))

// The agents through the spawner, each with `env` but the host's hooks. A CLI is there when the shell
// finds it on the PATH.
export const AgentsProcesses = (env: Record<string, string | undefined>) =>
  Layer.effect(Agents)(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const onPath = (command: string) =>
        which(command).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner))
      const problemsOf = (agent: Agent) => {
        const refused = unmakeable(agent)
        if (refused.length > 0) return Effect.succeed(refused)
        return Effect.map(onPath(agent.kind), (there) =>
          there ? [] : [`${agentLabel(agent)}: ${agent.kind} is not on the PATH`],
        )
      }
      return Agents.of({
        ask: ({ agent, prompt, session }) =>
          Effect.gen(function* () {
            const invocation = yield* Effect.fromResult(headlessInvocation(agent, prompt, session))
            const stdout = yield* runAgent(invocation, { env })
            return yield* Effect.fromResult(parseReply(agent.kind, stdout))
          }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner)),
        problems: (agents) => Effect.map(Effect.forEach(agents, problemsOf), (lines) => lines.flat()),
      })
    }),
  )
