// The `body` area of `lntt check`: the retrospective block of a pull request body, of a candidate's
// retrospective comment, and of the pull request template; and how the review findings a body lists
// ended.

import {
  checkBody,
  RETRO_END,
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

// A list item that starts with the id of a review finding, bold, code or a checkbox around it.
const ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/
const FINDING = /^(?:\[[ xX]\]\s+)?[*_`]*(f\d+)(?![\w-])/
// How it ended, after a dash, as `lntt review status --body` prints it (src/review/domain/endings.ts): the
// issue by its number, with or without its repository, or by its address.
const ENDED =
  /\s(?:—|–|-)\s+(?:fixed(?=[\s:.,;)]|$)|dropped:\s*\S|followed up:\s*(?:(?:[\w.-]+\/[\w.-]+)?#[1-9]\d*|https?:\/\/\S+\/issues\/[1-9]\d*))/

// What ends the line of an open one, whatever its sentence says.
const LEFT_OPEN = /\s(?:—|–|-)\s+open\s*$/

// The lines of a body that can list a finding: not the retrospective's, whose items may cite one of
// another pull request, nor a code block's or a comment's, which starts its line: a finding's
// sentence may quote the mark of one.
function listing(text: string): string[] {
  const lines: string[] = []
  let retro = false
  let fence: string | null = null
  for (const line of text
    .replaceAll('\r\n', '\n')
    .replace(/^[ \t]*<!--(?! retro:(?:start|end) -->)[\s\S]*?-->/gm, '')
    .split('\n')) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
    if (line.trim() === RETRO_START) retro = true
    else if (line.trim() === RETRO_END) retro = false
    else if (retro) continue
    else if (fence !== null) {
      if (mark?.startsWith(fence)) fence = null
    } else if (mark) fence = mark
    else lines.push(line)
  }
  return lines
}

// The findings the body lists that do not say how they ended: an item is its line and the ones it
// wraps onto, up to the next item or a blank line.
export function openFindingsListed(text: string): string[] {
  const items: string[] = []
  let current = false
  for (const line of listing(text)) {
    const item = ITEM.exec(line)
    if (item) {
      items.push(item[1] as string)
      current = true
    } else if (line.trim() === '' || /^#/.test(line)) current = false
    else if (current) items[items.length - 1] += ` ${line.trim()}`
  }
  return items.flatMap((item) => {
    const id = FINDING.exec(item)?.[1]
    return id === undefined || (ENDED.test(item) && !LEFT_OPEN.test(item)) ? [] : [id]
  })
}

// Every review finding a body lists is fixed, dropped with a reason or followed up by an issue. With
// no body given nothing is said: the retrospective already is NOT RUN.
export function findingResults(body: RetroText | undefined): Result[] {
  if (body === undefined) return []
  const result = (status: Status, message: string): Result => ({
    area: 'body',
    check: 'findings',
    status,
    path: null,
    line: null,
    message: `${body.from}: ${message}`,
  })
  const open = openFindingsListed(body.text)
  if (open.length === 0) return [result('PASS', 'no review finding is listed open')]
  return open.map((id) =>
    result(
      'FAIL',
      `${id} is listed with no end: write "— fixed", "— dropped: <reason>" or "— followed up: #<issue>", as pnpm exec lntt review status --body prints it`,
    ),
  )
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
