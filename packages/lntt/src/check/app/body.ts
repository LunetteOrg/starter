// `lntt check body`: the retrospective block of the body given and the review findings it lists, and (alone or `template`) of the
// pull request template. What it says is ../domain/body.ts.

import * as Effect from 'effect/Effect'
import { candidateConfigOf } from '../../ci/domain/candidate-config.ts'
import { Stdin } from '../../ports/stdin.ts'
import { retroComment } from '../../pull-request/domain/retrospective.ts'
import { isCandidate } from '../../retro/domain/append.ts'
import type { CheckOptions } from '../domain/areas.ts'
import { findingResults, type RetroText, retrospectiveResults, templatePath, templateResult } from '../domain/body.ts'
import type { Result } from '../domain/results.ts'
import { ProjectTree } from '../ports/project-tree.ts'
import { PullRequests } from '../ports/pull-requests.ts'

// Where the body is read from: stdin, or a pull request, the current branch's when it has no number.
export type BodySource = 'stdin' | { pr?: number }

// The text the retrospective block is looked for in. A candidate's is not in its body, which the
// automation rebuilds at every squash, but in its retrospective comment.
export const readBody = Effect.fnUntraced(function* (source: BodySource, data: Record<string, unknown>) {
  if (source === 'stdin') return { text: yield* (yield* Stdin).read, from: 'stdin' } satisfies RetroText
  const pulls = yield* PullRequests
  const found = yield* pulls.read(source.pr)
  if (isCandidate(candidateConfigOf(data), found.headRefName)) {
    const comment = retroComment(yield* pulls.comments(found.number))
    return {
      text: comment?.body ?? '',
      from: `${comment === null ? 'the comments' : 'the retrospective comment'} of candidate #${found.number}`,
    } satisfies RetroText
  }
  return {
    text: found.body ?? '',
    from: source.pr === undefined ? "the current branch's pull request" : `pull request #${source.pr}`,
  } satisfies RetroText
})

export const bodyArea = Effect.fnUntraced(function* (
  check: string | undefined,
  { root, data }: CheckOptions,
  body?: RetroText,
) {
  const results: Result[] = []
  if (check !== 'template') {
    results.push(...retrospectiveResults({ data, ...(body === undefined ? {} : { body }) }), ...findingResults(body))
  }
  if (check === undefined || check === 'template') {
    const path = templatePath(data)
    results.push(templateResult(path, yield* (yield* ProjectTree).text(root, path), data))
  }
  return results
})
