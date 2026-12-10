// The `body` area of `lntt check`: the retrospective block of a pull request body, of a candidate's
// retrospective comment, and of the pull request template.

import {
  checkBody,
  RETRO_START,
  retrospectiveBlock,
  retrospectiveRules,
} from '../../pull-request/domain/retrospective.ts'
import type { Result, Status } from './results.ts'

// The text a retrospective block is looked for in, and where it was read from.
export interface RetroText {
  text: string
  from: string
}

// The retrospective block in a pull request body, which is not in the repository and is given to
// the area (without one the check does not run).
export function retrospectiveResults(options: { body?: RetroText; data: Record<string, unknown> }): Result[] {
  const result = (status: Status, message: string): Result => ({
    area: 'body',
    check: 'retrospective',
    status,
    path: null,
    line: null,
    message,
  })
  if (options.body === undefined) {
    return [result('NOT RUN', 'no pull request body given: pnpm exec lntt check body [--pr <n> | -]')]
  }
  const problems = checkBody(options.body.text, retrospectiveRules(options.data))
  if (problems.length === 0) return [result('PASS', `${options.body.from}: every retrospective label is filled`)]
  return problems.map((p) => result('FAIL', `${options.body?.from}: ${p}`))
}

// The pull request template the configuration names (delivery.pullRequest.template).
export function templatePath(data: Record<string, unknown>): string {
  const pullRequest = (data.delivery as { pullRequest?: { template?: string } } | undefined)?.pullRequest
  return pullRequest?.template ?? '.github/pull_request_template.md'
}

// The template must hold the block `lntt pr block` prints, so a label added to the configuration
// reaches it; `text` is null when there is no template.
export function templateResult(path: string, text: string | null, data: Record<string, unknown>): Result {
  const result = (status: Status, message: string): Result => ({
    area: 'body',
    check: 'template',
    status,
    path,
    line: null,
    message,
  })
  if (text === null) return result('NOT RUN', 'no pull request template')
  const lines = text.replaceAll('\r\n', '\n')
  if (!lines.split('\n').some((l) => l.trim() === RETRO_START)) {
    return result('FAIL', 'no retrospective block: paste what pnpm exec lntt pr block prints')
  }
  if (!lines.includes(retrospectiveBlock(retrospectiveRules(data)).trimEnd())) {
    return result(
      'FAIL',
      'the retrospective block differs from the configuration: replace it with what pnpm exec lntt pr block prints',
    )
  }
  return result('PASS', 'the retrospective block is the one lntt pr block prints')
}
