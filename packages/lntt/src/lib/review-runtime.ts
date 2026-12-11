// The library's askAll and runRound on Effect's runtime: the use cases of the review area over the
// caller's Promises, each rejection the call's.

import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import { FsLive } from '../platform/fs.ts'
import { AgentsSpawn, type Spawn } from '../review/adapters/agents-spawn.ts'
import { PromptTextsPackage } from '../review/adapters/prompt-texts-package.ts'
import { askAll } from '../review/app/ask-agents.ts'
import { runRound } from '../review/app/run-round.ts'
import type { AgentAnswer, AgentProgress, AgentQuestion } from '../review/domain/agent.ts'
import type { ReviewConfig } from '../review/domain/config.ts'
import type { RoundResult } from '../review/domain/round.ts'
import type { CheckedFinding } from '../review/domain/verdict.ts'
import { PromptTexts } from '../review/ports/prompt-texts.ts'
import type { Ask, AskOptions, RoundInput } from './review.ts'

// The caller's Spawn as the agents, its signal as the stop, its progress called as each event happens.
export function askWithSpawn(
  questions: AgentQuestion[],
  spawn: Spawn,
  progress: (event: AgentProgress) => void,
  options: AskOptions,
): Promise<AgentAnswer[]> {
  const signal = options.signal
  const stop = signal === undefined ? undefined : Deferred.makeUnsafe<string>()
  const abort = () => {
    if (stop && signal) Deferred.doneUnsafe(stop, Effect.succeed(String(signal.reason)))
  }
  if (signal?.aborted) abort()
  else signal?.addEventListener('abort', abort, { once: true })
  return Effect.runPromise(
    askAll(questions, {
      ...(options.perProvider === undefined ? {} : { perProvider: options.perProvider }),
      ...(options.optionalGraceMs === undefined ? {} : { optionalGraceMs: options.optionalGraceMs }),
      ...(stop === undefined ? {} : { stop }),
      progress: (event) => Effect.sync(() => progress(event)),
    }).pipe(Effect.provide(AgentsSpawn(spawn))),
  ).finally(() => signal?.removeEventListener('abort', abort))
}

// With no readBrief a brief is read from the working directory, and with no templates lntt's own are.
export function runRoundWith(
  config: ReviewConfig,
  input: RoundInput,
  ask: Ask,
  open: CheckedFinding[],
): Promise<RoundResult> {
  const { readBrief, cite, templates, ...values } = input
  const sync = <A>(run: () => A) => Effect.try({ try: run, catch: (error) => error })
  const round = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    return yield* runRound<unknown>(
      config,
      {
        ...values,
        templates: templates ?? (yield* (yield* PromptTexts).templates),
        readBrief: readBrief
          ? (path: string) => sync(() => readBrief(path))
          : (path: string) => fs.readFileString(path),
        ...(cite ? { cite: (path: string, line: number | null) => sync(() => cite(path, line)) } : {}),
      },
      (questions) => Effect.tryPromise({ try: () => ask(questions), catch: (error) => error }),
      open,
    )
  })
  return Effect.runPromise(round.pipe(Effect.provide(PromptTextsPackage.pipe(Layer.provideMerge(FsLive)))))
}
