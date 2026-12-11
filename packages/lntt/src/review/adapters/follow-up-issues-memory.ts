// The issues a finding is followed up by, in memory: what each number names, and the numbers asked. A
// number not given names nothing. `down` is what the tracker says instead of answering.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { FollowUpIssues, IssueUnread } from '../ports/follow-up-issues.ts'

export interface IssuesState {
  numbers: Record<number, 'issue' | 'pull request'>
  readonly asked: number[]
  down?: string | null
}

export const FollowUpIssuesMemory = (state: IssuesState) =>
  Layer.succeed(FollowUpIssues)(
    FollowUpIssues.of({
      find: (number) =>
        Effect.suspend(() => {
          state.asked.push(number)
          if (typeof state.down === 'string') return Effect.fail(new IssueUnread({ said: state.down }))
          return Effect.succeed(state.numbers[number] ?? ('nothing' as const))
        }),
    }),
  )
