// The Ready check: which issues at the board's first status meet the criteria of
// `board.fields.status.ready`, as far as a machine can tell, and what is missing for the
// others (docs/process/board.md, Status). Two use cases read it: `lntt board ready`
// (../app/ready.ts) assesses every issue at the first status; the candidate's merge
// (src/ci/app/steps/ready-after-merge.ts) the issues waiting on what it closed. Whether the body lets
// an agent start cold is a judgement, and no part of it.
//
// The rules come from the configuration, with no name written here, and each criterion
// holds only when the configuration has what it reads: no board.fields.size, no size to
// ask for. Plain logic: what GitHub answers becomes these facts in the GitHub adapter
// (../adapters/github.ts).

import { DEFAULT_READY } from '../../config/domain/defaults.ts'
import { sameName } from './names.ts'

interface FieldRule {
  name: string
  // Where the value lives: on the board's item, or on the issue (an organization's
  // issue field, which reads back null on the item).
  onIssue: boolean
}

export interface ReadyRules {
  project: { owner: string; ownerType: string; number: number; title?: string }
  status: { name: string; initial: string; ready: string }
  priority?: FieldRule
  size?: FieldRule
  types?: { known: string[]; children: string[]; standalone: string[] }
  subIssues: boolean
  blockedBy: boolean
}

interface FieldConfig {
  name?: string
  kind?: string
  options?: string[]
  initial?: string
  ready?: string
}

interface BoardSection {
  provider?: string
  github?: { project?: { owner: string; ownerType?: string; number: number; title?: string } }
  issueTypes?: { parents?: string[]; children?: string[]; standalone?: string[] }
  subIssues?: boolean
  blockedBy?: boolean
  fields?: Record<string, FieldConfig | undefined>
}

const fieldRule = (field: FieldConfig | undefined): FieldRule | undefined =>
  field?.name ? { name: field.name, onIssue: field.kind === 'issue' } : undefined

// The rules of a project's configuration, or null when it has no GitHub board with a
// status on the board's items: there is nothing to check.
export function readyRules(data: Record<string, unknown>): ReadyRules | null {
  const board = data.board as BoardSection | undefined
  const project = board?.github?.project
  const status = board?.fields?.status
  if (!board || (board.provider ?? 'github') !== 'github' || !project || !status?.name || status.kind === 'issue') {
    return null
  }
  const initial = status.initial ?? status.options?.[0]
  if (!initial) return null
  const { parents, children, standalone } = board.issueTypes ?? {}
  const priority = fieldRule(board.fields?.priority)
  const size = fieldRule(board.fields?.size)
  return {
    project: { ...project, ownerType: project.ownerType ?? 'organization' },
    status: { name: status.name, initial, ready: status.ready ?? DEFAULT_READY },
    ...(priority ? { priority } : {}),
    ...(size ? { size } : {}),
    ...(board.issueTypes
      ? {
          types: {
            known: [...(parents ?? []), ...(children ?? [])],
            children: children ?? [],
            standalone: standalone ?? [],
          },
        }
      : {}),
    subIssues: board.subIssues === true,
    blockedBy: board.blockedBy === true,
  }
}

export interface ReadyFacts {
  number: number
  title: string
  type: string | null
  parent: number | null
  openSubIssues: number
  // null: a blocker the token cannot read.
  blockers: Array<{ number: number; repo: string; open: boolean } | null>
  moreBlockers: boolean
  // It has more issue fields than one read holds: one not seen may still be set.
  moreFields: boolean
  // The names of the priority and the size, when set.
  fields: string[]
}

export type ReadyVerdict =
  | { kind: 'eligible' }
  | { kind: 'missing'; missing: string[] }
  | { kind: 'holds'; open: number }

export const holdsLine = (open: number) => `holds ${open} open sub-issue${open === 1 ? '' : 's'}`

// An issue that holds open sub-issues is picked up through them, and is out of the check.
// A blocker that cannot be read counts as open: a wrong move costs a status change, and
// a missing line says what to look at.
export function assess(rules: ReadyRules, issue: ReadyFacts, repo: string): ReadyVerdict {
  if (issue.openSubIssues > 0) return { kind: 'holds', open: issue.openSubIssues }
  const missing: string[] = []
  const { types } = rules
  if (types) {
    if (!issue.type) missing.push('type')
    else if (!types.known.some((t) => sameName(t, issue.type as string))) {
      missing.push(`a type of board.issueTypes (not ${issue.type})`)
    }
    const isChild = issue.type !== null && types.children.some((t) => sameName(t, issue.type as string))
    const alone = issue.type !== null && types.standalone.some((t) => sameName(t, issue.type as string))
    if (rules.subIssues && isChild && !alone && issue.parent === null) missing.push('parent')
  }
  for (const rule of [rules.priority, rules.size]) {
    if (rule && !issue.fields.includes(rule.name)) {
      missing.push(
        rule.onIssue && issue.moreFields ? `${rule.name} (more issue fields than one read holds)` : rule.name,
      )
    }
  }
  if (rules.blockedBy) {
    for (const blocker of issue.blockers) {
      if (blocker === null) missing.push('a blocker this token cannot read')
      else if (blocker.open) missing.push(`open blocker ${blockerRef(blocker, repo)}`)
    }
    if (issue.moreBlockers) missing.push('more blockers than one read holds')
  }
  return missing.length > 0 ? { kind: 'missing', missing } : { kind: 'eligible' }
}

const blockerRef = ({ number, repo }: { number: number; repo: string }, here: string) =>
  sameName(repo, here) ? `#${number}` : `${repo}#${number}`

// What a move writes on the configured Project.
export interface ReadyTarget {
  project: string
  item: string
  field: string
  option: string
}

// The Project does not have what the configuration names: for a person to bring into
// line (lntt board sync), never created here.
export class NotOnBoard extends Error {}

export interface ProjectIssue extends ReadyFacts {
  verdict: ReadyVerdict
  target: ReadyTarget
}

// --- One issue, for the candidate's merge -----------------------------------------

export interface WaitingOnIssue {
  // The closed issue's state as read: only a closed one unblocks anything.
  closed: boolean
  // The open issues of this repository blocked by it: another repository's configuration
  // speaks for that repository's.
  blocked: number[]
  // It blocks more issues than one read holds.
  more: boolean
}

export interface IssueOnBoard {
  facts: ReadyFacts
  verdict: ReadyVerdict
  // The issue's status on the configured Project; null when it is not on it.
  status: string | null
  target: ReadyTarget | null
}
