// TriggerActions: what started the run (../ports/trigger.ts), from GitHub Actions: the event's file
// and the variables of the run, which ../live.ts reads from the environment.

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Predicate from 'effect/Predicate'
import type { PullRequest } from '../domain/candidate.ts'
import { Trigger, type TriggerEvent, TriggerUnread } from '../ports/trigger.ts'

// The pull request of a `pull_request` event.
interface EventPullRequest {
  number: number
  title: string
  body: string | null
  base: { ref: string; repo?: { full_name: string } | null }
  head: { ref: string; repo?: { full_name: string } | null }
  labels?: Array<{ name: string }>
  merged?: boolean
  user?: { login: string } | null
}

export function pullRequestOfEvent(pr: EventPullRequest): PullRequest {
  return {
    number: pr.number,
    title: pr.title,
    body: pr.body ?? '',
    baseRef: pr.base.ref,
    headRef: pr.head.ref,
    labels: (pr.labels ?? []).map((label) => label.name),
    merged: Boolean(pr.merged),
    ...(pr.user?.login ? { author: pr.user.login } : {}),
    // A head repository GitHub deleted (a fork removed) is null: not this repository.
    ...(pr.base.repo ? { fromFork: pr.head.repo?.full_name !== pr.base.repo.full_name } : {}),
  }
}

// The run as Actions describes it, from GITHUB_EVENT_PATH, GITHUB_EVENT_NAME, GITHUB_SHA,
// GITHUB_REF_NAME, GITHUB_WORKFLOW_REF and GITHUB_ACTIONS; none of them outside it.
export interface ActionsRun {
  readonly eventPath?: string | undefined
  readonly eventName?: string | undefined
  readonly sha?: string | undefined
  readonly refName?: string | undefined
  readonly workflowRef?: string | undefined
  readonly actions: boolean
}

// `owner/repo/.github/workflows/ci.yml@refs/heads/main` → `ci.yml`.
const workflowFile = (ref: string) => ref.split('@')[0]?.split('/').pop() ?? ''

export const TriggerActions = (run: ActionsRun) =>
  Layer.effect(Trigger)(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      // The event GitHub wrote: a JSON object, else a TriggerUnread naming the file.
      const read = (path: string) =>
        fs.readFileString(path).pipe(
          Effect.mapError(({ message }) => new TriggerUnread({ message })),
          Effect.flatMap((raw) =>
            Effect.try({
              try: () => JSON.parse(raw) as unknown,
              catch: (error) => new TriggerUnread({ message: `${path}: ${(error as Error).message}` }),
            }),
          ),
          Effect.flatMap((event) =>
            Predicate.isObject(event) && !Array.isArray(event)
              ? Effect.succeed(event as Record<string, unknown>)
              : Effect.fail(new TriggerUnread({ message: `${path} holds no event object` })),
          ),
        )
      const eventOf = (event: Record<string, unknown>): TriggerEvent =>
        event.pull_request
          ? {
              kind: 'pull-request',
              action: event.action as string,
              pr: pullRequestOfEvent(event.pull_request as EventPullRequest),
            }
          : {
              kind: 'other',
              ref: String(event.ref ?? ''),
              name: String(event.ref || run.eventName || 'without a pull request'),
            }
      return Trigger.of({
        event: run.eventPath ? Effect.map(read(run.eventPath), eventOf) : Effect.succeed(null),
        // An unreadable event has no previous tip, and no previous tip is not proved.
        before: run.eventPath
          ? read(run.eventPath).pipe(
              Effect.map((event) => (typeof event.before === 'string' ? event.before : '')),
              Effect.orElseSucceed(() => ''),
            )
          : Effect.succeed(''),
        commit: run.sha || undefined,
        branch: run.refName,
        workflow: workflowFile(run.workflowRef ?? '') || undefined,
        annotated: run.actions,
      })
    }),
  )
