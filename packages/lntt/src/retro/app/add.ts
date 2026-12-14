// `lntt retro add`: one item under one label of the candidate's retrospective comment, or of the
// pull request --pr names. It asks only for ports: RetroThread, ProjectConfig and Effect's
// Console.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { candidateNumber, openCandidateOf } from '../../branch/domain/base.ts'
import { retrospectiveComment } from '../../ci/domain/candidate-comments.ts'
import { type CandidateConfig, candidateConfigOf } from '../../ci/domain/candidate-config.ts'
import { ProjectConfig } from '../../config/ports/project-config.ts'
import {
  appendRetro,
  findLabel,
  type RetrospectiveRules,
  retroComment,
  retrospectiveBlock,
  retrospectiveRules,
} from '../../pull-request/domain/retrospective.ts'
import { ATTEMPTS, itemCount, sentenceOf } from '../domain/append.ts'
import { RetroFailed, RetroThread } from '../ports/retro-thread.ts'

// What `lntt retro add` was asked. `dryRun`: the writes are said, not made (the adapter says them), so nothing is read back.
export interface AddAsked {
  readonly label: string
  readonly item: string
  readonly pr?: number
  readonly dryRun: boolean
}

// What lntt retro reads of the project: the retrospective's labels, and delivery.candidate with
// the comment the candidate automation opens a candidate with (null without one: only --pr).
export interface RetroProject {
  rules: RetrospectiveRules
  candidate: { config: CandidateConfig; comment: string } | null
}

// What lntt retro reads of the project's configuration (the defaults with no file).
export function projectOf(data: Record<string, unknown>): RetroProject {
  const config = candidateConfigOf(data)
  return {
    rules: retrospectiveRules(data),
    candidate: config === null ? null : { config, comment: retrospectiveComment(config) },
  }
}

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

// The project as lntt retro reads it; a configuration that does not validate is a RetroFailed.
const configured = Effect.flatMap(ProjectConfig, (config) => config.data).pipe(
  Effect.flatMap((data) => Effect.try({ try: () => projectOf(data), catch: (cause) => cause })),
  Effect.mapError((cause) => new RetroFailed({ message: message(cause) })),
)

// The text with the item appended; a body with no block or no line for the label is a refusal.
const appended = (text: string, label: string, sentence: string, rules: RetrospectiveRules) =>
  Effect.try({
    try: () => appendRetro(text, label, sentence, rules),
    catch: (cause) => new RetroFailed({ message: message(cause) }),
  })

// Appends the item under the label it names, on the pull request --pr names or the open candidate.
// A candidate opened before the automation wrote the comment gets one, with the item in it. The
// comment is rewritten whole, so two appends at the same moment could drop one, and two creations
// make two comments: the comments are read again after the write, and the append done again on
// the retrospective comment when the item is not in it. Its pull request, its label and whether
// the comment that holds the item is one this run created.
export const retroAdd = Effect.fnUntraced(function* (project: RetroProject, asked: AddAsked, repo: string) {
  const { rules, candidate } = project
  const label = findLabel(rules, asked.label)
  if (label === null)
    return yield* new RetroFailed({ message: `no label "${asked.label}": one of ${rules.lines.join(', ')}` })
  const sentence = sentenceOf(asked.item)
  if (sentence === '') return yield* new RetroFailed({ message: 'the item is empty: one sentence' })
  const thread = yield* RetroThread
  let number = asked.pr
  if (number === undefined && candidate !== null) {
    const { prefix, base } = candidate.config
    const open = (yield* thread.openPullRequests({ repo, base, prefix }))
      .filter((pr) => candidateNumber(prefix, pr.headRefName) !== null)
      .sort((a, b) => (candidateNumber(prefix, a.headRefName) ?? 0) - (candidateNumber(prefix, b.headRefName) ?? 0))
    number = openCandidateOf(open, prefix)?.number
  }
  if (number === undefined) {
    const where =
      candidate === null ? 'no delivery.candidate' : `${candidate.config.prefix}<N> into ${candidate.config.base}`
    return yield* new RetroFailed({ message: `no open candidate (${where}): give the pull request with --pr <n>` })
  }
  const pr = number
  let created = false
  let before = 0
  // Each pass reads the comment: the first checks nothing, each later one checks the write before
  // it, and writes again when the item was dropped.
  for (let pass = 0; pass <= ATTEMPTS; pass++) {
    const found = retroComment(yield* thread.comments({ repo, number: pr }))
    if (pass > 0 && found !== null && itemCount(found.body, label, sentence) > before) return { pr, label, created }
    if (pass === ATTEMPTS) break
    if (found === null) {
      const empty = candidate === null ? retrospectiveBlock(rules) : candidate.comment
      yield* thread.comment({ repo, number: pr, body: yield* appended(empty, label, sentence, rules) })
      created = true
      before = 0
    } else {
      created = false
      before = itemCount(found.body, label, sentence)
      yield* thread.update({ repo, id: found.id, body: yield* appended(found.body, label, sentence, rules) })
    }
    if (asked.dryRun) return { pr, label, created }
  }
  return yield* new RetroFailed({
    message: `the item is not in the retrospective comment of #${pr} after ${ATTEMPTS} writes: another append ran at the same time; run it again`,
  })
})

// The item added, and where it went.
export const addItem = Effect.fnUntraced(function* (asked: AddAsked) {
  const project = yield* configured
  const repo = yield* (yield* RetroThread).repository
  const { pr, label, created } = yield* retroAdd(project, asked, repo)
  yield* Console.log(
    `retro: ${asked.dryRun ? 'would add' : 'added'} under "${label}" on #${pr}${created ? ', in a new retrospective comment' : ''}.`,
  )
})
