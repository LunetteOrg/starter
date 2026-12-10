// BoardStoreGitHub: the board's port (../ports/board-store.ts) on a GitHub Project and its
// organization's issue types, over GitHub's GraphQL API through the Gh service
// (docs/adr/effect-in-lntt.md#services). It is the only place that knows the board is on GitHub:
// the queries and the mutations, how GitHub's answers read as the board's state and the Ready
// check's facts, GitHub's limits (one page of fields, types and views; a pause between writes).
//
// The candidate's merge (src/ci/candidate-steps.ts) runs the queries of one issue below over its
// own two tokens: its area has not taken the shape of docs/adr/lntt-architecture.md yet, and #367
// replaces these imports with the board's port.

import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Ref from 'effect/Ref'
import { Gh, type GhError } from '../../platform/gh.ts'
import { sameName } from '../domain/names.ts'
import {
  type BoardRef,
  type BoardRemoval,
  type BoardState,
  type BoardStep,
  BoardUnread,
  removalKey,
} from '../domain/plan.ts'
import {
  assess,
  type IssueOnBoard,
  NotOnBoard,
  type ProjectIssue,
  type ReadyFacts,
  type ReadyRules,
  type ReadyTarget,
  type WaitingOnIssue,
} from '../domain/ready.ts'
import { BoardFailed, BoardStore, planned } from '../ports/board-store.ts'

// Between two writes: GitHub's secondary rate limit drops writes sent faster, and does
// not show in rate_limit.
export const PAUSE_MS = 1200

// What a failure of gh says: gh's own message, as a BoardFailed.
const said = (error: GhError | BoardFailed) =>
  error._tag === 'GhError' ? new BoardFailed({ message: error.output || error.message }) : error

const FIELDS = `fields(first:100){ pageInfo{ hasNextPage } nodes{
  ... on ProjectV2FieldCommon{ id databaseId name dataType }
  ... on ProjectV2SingleSelectField{ options{ id name color description } } } }`

const NAMES = 'nodes{ ... on ProjectV2FieldCommon{ name } }'
const VIEWS = `views(first:50){ pageInfo{ hasNextPage } nodes{ id number name layout filter
  fields(first:50){ pageInfo{ hasNextPage } ${NAMES} } groupByFields(first:5){ ${NAMES} }
  verticalGroupByFields(first:5){ ${NAMES} } } }`

type Page<T> = { nodes: T[]; pageInfo?: { hasNextPage: boolean } }
type Names = { nodes: { name?: string }[]; pageInfo?: { hasNextPage: boolean } }
type LiveView = {
  id: string
  number: number
  name: string
  layout: string
  filter: string | null
  fields?: Names
  groupByFields?: Names
  verticalGroupByFields?: Names
}
const names = (list?: Names) => (list?.nodes ?? []).flatMap((n) => (n.name ? [n.name] : []))

// The query that reads the Project, its fields and views, and the organization's issue types.
export function boardQuery(project: BoardRef): string {
  return project.ownerType === 'user'
    ? `query($owner:String!,$number:Int!){ user(login:$owner){ id projectV2(number:$number){ id url ${FIELDS} ${VIEWS} } } }`
    : `query($owner:String!,$number:Int!){ organization(login:$owner){ id projectV2(number:$number){ id url ${FIELDS} ${VIEWS} }
        issueTypes(first:50){ pageInfo{ hasNextPage } nodes{ id name description } } } }`
}

// The board GitHub answered; a missing Project, or one past what one read holds, is a BoardUnread.
export function boardStateOf(data: Record<string, unknown>, project: BoardRef): BoardState {
  const user = project.ownerType === 'user'
  const owner = data[user ? 'user' : 'organization'] as
    | {
        id: string
        projectV2: {
          id: string
          url: string
          fields: Page<BoardState['fields'][number]>
          views?: Page<LiveView>
        } | null
        issueTypes?: Page<NonNullable<BoardState['issueTypes']>[number]>
      }
    | undefined
  if (!owner?.projectV2) throw new BoardUnread(`no Project ${project.number} of ${project.owner}`)
  // One page each: past it, a field or a type that exists would look missing, and be created again.
  if (owner.projectV2.fields.pageInfo?.hasNextPage)
    throw new BoardUnread('the Project has more than 100 fields: not read whole')
  if (owner.issueTypes?.pageInfo?.hasNextPage)
    throw new BoardUnread('the organization has more than 50 issue types: not read whole')
  return {
    projectId: owner.projectV2.id,
    url: owner.projectV2.url,
    owner: project.owner,
    ownerId: user ? null : owner.id,
    // A field the token cannot see comes back as an empty object.
    fields: owner.projectV2.fields.nodes.filter((f) => f.id),
    issueTypes: user ? null : (owner.issueTypes?.nodes ?? []),
    viewsComplete:
      !owner.projectV2.views?.pageInfo?.hasNextPage &&
      !(owner.projectV2.views?.nodes ?? []).some((v) => v.fields?.pageInfo?.hasNextPage),
    views: (owner.projectV2.views?.nodes ?? []).map((v) => ({
      id: v.id,
      number: v.number,
      name: v.name,
      layout: v.layout,
      filter: v.filter ?? '',
      fields: names(v.fields),
      groupBy: names(v.groupByFields),
      columns: names(v.verticalGroupByFields),
    })),
  }
}

const UPDATE_FIELD =
  'mutation($input:UpdateProjectV2FieldInput!){ updateProjectV2Field(input:$input){ projectV2Field{ ... on ProjectV2FieldCommon{ id } } } }'
const UPDATE_VIEW =
  'mutation($input:UpdateProjectV2ViewInput!){ updateProjectV2View(input:$input){ projectV2View{ id } } }'
const UPDATE_TYPE = 'mutation($input:UpdateIssueTypeInput!){ updateIssueType(input:$input){ issueType{ id } } }'

// The board's port on GitHub. `repository`: the repository the Ready check speaks for when the
// session names one (GITHUB_REPOSITORY, read by ../live.ts); without it, the one gh works on.
export const BoardStoreGitHub = (options: { readonly repository?: string } = {}) =>
  Layer.effect(BoardStore)(
    Effect.gen(function* () {
      const gh = yield* Gh
      // When the last write was sent: the next one waits until PAUSE_MS have passed since.
      const lastWrite = yield* Ref.make<number | null>(null)
      const write = (query: string, variables: Record<string, unknown>) =>
        Effect.gen(function* () {
          const last = yield* Ref.get(lastWrite)
          const now = yield* Clock.currentTimeMillis
          if (last !== null && now - last < PAUSE_MS) yield* Effect.sleep(PAUSE_MS - (now - last))
          const answer = yield* gh.graphql(query, variables)
          yield* Ref.set(lastWrite, yield* Clock.currentTimeMillis)
          return answer
        })

      const read = Effect.fnUntraced(function* (board: BoardRef) {
        const data = yield* gh.graphql(boardQuery(board), { owner: board.owner, number: board.number }).pipe(
          Effect.mapError((error) => {
            const message = error.output || error.message
            const hint = /resolve to an Organization/.test(message)
              ? '\n(board.github.project.ownerType defaults to organization: a Project of a user says "user")'
              : ''
            return new BoardFailed({ message: `${message}${hint}` })
          }),
        )
        return yield* planned(() => boardStateOf(data, board))
      })

      const countHolders = Effect.fnUntraced(function* (state: BoardState, removals: ReadonlyArray<BoardRemoval>) {
        const values = new Map<string, Map<string, number>>()
        const counts = new Map<string, number>()
        for (const what of removals) {
          if ('type' in what) {
            const data = (yield* gh.graphql(
              'query($q:String!){ search(query:$q, type:ISSUE, first:1){ issueCount } }',
              {
                q: `org:${state.owner} type:"${what.type}"`,
              },
            )) as { search: { issueCount: number } }
            counts.set(removalKey(what), data.search.issueCount)
            continue
          }
          let held = values.get(what.field)
          if (!held) {
            held = new Map()
            let after: string | null = null
            do {
              const data = (yield* gh.graphql(
                `query($p:ID!,$field:String!,$after:String){ node(id:$p){ ... on ProjectV2{ items(first:100, after:$after){
            pageInfo{ hasNextPage endCursor }
            nodes{ v: fieldValueByName(name:$field){ ... on ProjectV2ItemFieldSingleSelectValue{ name } } } } } } }`,
                { p: state.projectId, field: what.field, after },
              )) as {
                node: {
                  items: {
                    pageInfo: { hasNextPage: boolean; endCursor: string | null }
                    nodes: { v: { name?: string } | null }[]
                  }
                }
              }
              for (const item of data.node.items.nodes) {
                if (item.v?.name) held.set(item.v.name, (held.get(item.v.name) ?? 0) + 1)
              }
              after = data.node.items.pageInfo.hasNextPage ? data.node.items.pageInfo.endCursor : null
            } while (after)
            values.set(what.field, held)
          }
          counts.set(removalKey(what), held.get(what.option) ?? 0)
        }
        return counts
      })

      const fieldIds = Effect.fnUntraced(function* (state: BoardState, wanted: string[]) {
        return yield* Effect.forEach(wanted, (name) =>
          Effect.gen(function* () {
            const known = state.fields.find((f) => f.name === name)?.id
            if (known) return known
            const data = (yield* gh.graphql(
              'query($p:ID!,$name:String!){ node(id:$p){ ... on ProjectV2{ field(name:$name){ ... on ProjectV2FieldCommon{ id } } } } }',
              { p: state.projectId, name },
            )) as { node: { field: { id: string } | null } | null }
            if (!data.node?.field) return yield* new BoardFailed({ message: `no field ${name} on the Project` })
            return data.node.field.id
          }),
        )
      })

      // One step of the plan, written. A view created with a filter takes a second write.
      const apply = Effect.fnUntraced(function* (state: BoardState, step: BoardStep) {
        switch (step.kind) {
          case 'createField':
            yield* write(
              'mutation($input:CreateProjectV2FieldInput!){ createProjectV2Field(input:$input){ projectV2Field{ ... on ProjectV2FieldCommon{ id } } } }',
              {
                input: {
                  projectId: state.projectId,
                  dataType: step.dataType,
                  name: step.name,
                  ...(step.options ? { singleSelectOptions: step.options } : {}),
                },
              },
            )
            return
          case 'renameField':
            yield* write(UPDATE_FIELD, { input: { fieldId: step.fieldId, name: step.to } })
            return
          case 'updateOptions':
            yield* write(UPDATE_FIELD, { input: { fieldId: step.fieldId, singleSelectOptions: step.options } })
            return
          case 'createIssueType':
            if (!state.ownerId) {
              return yield* new BoardFailed({ message: 'a Project owned by a user has no issue types' })
            }
            yield* write('mutation($input:CreateIssueTypeInput!){ createIssueType(input:$input){ issueType{ id } } }', {
              input: {
                ownerId: state.ownerId,
                name: step.name,
                isEnabled: true,
                color: 'GRAY',
                ...(step.description ? { description: step.description } : {}),
              },
            })
            return
          case 'renameIssueType':
            yield* write(UPDATE_TYPE, { input: { issueTypeId: step.id, name: step.to } })
            return
          case 'describeIssueType':
            yield* write(UPDATE_TYPE, { input: { issueTypeId: step.id, description: step.description } })
            return
          case 'createView': {
            // The create takes the name, the layout and the visible fields; the filter is set by an
            // update of the new view.
            const configuration = step.fields
              ? { configuration: { visibleFieldIds: yield* fieldIds(state, step.fields) } }
              : {}
            const data = (yield* write(
              'mutation($input:CreateProjectV2ViewInput!){ createProjectV2View(input:$input){ projectV2View{ id } } }',
              { input: { projectId: state.projectId, name: step.name, layout: step.layout, ...configuration } },
            )) as { createProjectV2View: { projectV2View: { id: string } } }
            // A new view has no filter: a blank one needs no write.
            if (step.filter?.trim()) {
              yield* write(UPDATE_VIEW, {
                input: { viewId: data.createProjectV2View.projectV2View.id, filter: step.filter },
              })
            }
            return
          }
          case 'updateView': {
            const { fields, ...rest } = step.input
            const configuration = fields ? { configuration: { visibleFieldIds: yield* fieldIds(state, fields) } } : {}
            yield* write(UPDATE_VIEW, { input: { viewId: step.id, ...rest, ...configuration } })
            return
          }
        }
      })

      // Every open issue of `repo` at the first status of the configured Project, page by page.
      const atFirstStatus = Effect.fnUntraced(function* (rules: ReadyRules, repo: string) {
        const query = firstStatusQuery(rules)
        const found: ProjectIssue[] = []
        let after: string | null = null
        do {
          const answer = yield* gh.graphql(query, { owner: rules.project.owner, number: rules.project.number, after })
          const page: ReturnType<typeof firstStatusPage> = yield* planned(() => firstStatusPage(rules, answer, repo))
          found.push(...page.found)
          after = page.after
        } while (after !== null)
        return found
      })

      return BoardStore.of({
        read,
        countHolders: (state, removals) => countHolders(state, removals).pipe(Effect.mapError(said)),
        apply: (state, step) => apply(state, step).pipe(Effect.mapError(said)),
        repository:
          options.repository !== undefined
            ? Effect.succeed(options.repository)
            : gh.repository.pipe(
                Effect.mapError(
                  (error) =>
                    new BoardFailed({
                      message: `${error.output || 'gh repo view failed'}\n(gh repo set-default, or GITHUB_REPOSITORY, names it)`,
                    }),
                ),
              ),
        atFirstStatus: (rules, repo) => atFirstStatus(rules, repo).pipe(Effect.mapError(said)),
        moveToReady: (target: ReadyTarget) =>
          Effect.asVoid(write(MOVE_TO_READY, { ...target })).pipe(Effect.mapError(said)),
      })
    }),
  )

// --- The Ready check ----------------------------------------------------------------

const ANY_VALUE = `{ __typename }`

// The two aliased fields of an item: f0 the priority, f1 the size, when they are on it.
const itemFields = (rules: ReadyRules) =>
  [rules.priority, rules.size]
    .map((rule, i) =>
      rule && !rule.onIssue ? `f${i}: fieldValueByName(name:${JSON.stringify(rule.name)}) ${ANY_VALUE}` : '',
    )
    .join(' ')

const STATUS_VALUE = (rules: ReadyRules) =>
  `status: fieldValueByName(name:${JSON.stringify(rules.status.name)}){ ... on ProjectV2ItemFieldSingleSelectValue{ name } }`

const STATUS_FIELD = (rules: ReadyRules) =>
  `field(name:${JSON.stringify(rules.status.name)}){ ... on ProjectV2SingleSelectField{ id options{ id name } } }`

const ISSUE_FIELD_NAME = '{ ... on IssueFieldCommon{ name } }'

const issueFields = (rules: ReadyRules) => `number title state repository{ nameWithOwner } issueType{ name }
  parent{ number } subIssuesSummary{ total completed }
  blockedBy(first:50){ pageInfo{ hasNextPage } nodes{ number state repository{ nameWithOwner } } }
  ${
    rules.priority?.onIssue || rules.size?.onIssue
      ? `issueFieldValues(first:100){ pageInfo{ hasNextPage } nodes{
    ... on IssueFieldDateValue{ field ${ISSUE_FIELD_NAME} }
    ... on IssueFieldMultiSelectValue{ field ${ISSUE_FIELD_NAME} }
    ... on IssueFieldNumberValue{ field ${ISSUE_FIELD_NAME} }
    ... on IssueFieldSingleSelectValue{ field ${ISSUE_FIELD_NAME} }
    ... on IssueFieldTextValue{ field ${ISSUE_FIELD_NAME} } } }`
      : ''
  }`

interface LiveIssue {
  number: number
  title: string
  state: string
  repository: { nameWithOwner: string }
  issueType: { name: string } | null
  parent: { number: number } | null
  subIssuesSummary?: { total: number; completed: number } | null
  blockedBy?: {
    pageInfo: { hasNextPage: boolean }
    nodes: Array<{ number: number; state: string; repository: { nameWithOwner: string } } | null>
  } | null
  issueFieldValues?: {
    pageInfo?: { hasNextPage: boolean }
    nodes: Array<{ field?: { name?: string } | null } | null>
  } | null
}

interface LiveValues {
  id: string
  isArchived?: boolean
  status?: { name?: string } | null
  f0?: unknown
  f1?: unknown
}

interface StatusField {
  id?: string
  options?: Array<{ id: string; name: string }>
}

function factsOf(rules: ReadyRules, issue: LiveIssue, item: LiveValues | null): ReadyFacts {
  const summary = issue.subIssuesSummary
  const onIssue = (issue.issueFieldValues?.nodes ?? []).flatMap((value) =>
    value?.field?.name ? [value.field.name] : [],
  )
  const fields = [rules.priority, rules.size].flatMap((rule, i) => {
    if (!rule) return []
    const set = rule.onIssue ? onIssue.includes(rule.name) : Boolean(item?.[i === 0 ? 'f0' : 'f1'])
    return set ? [rule.name] : []
  })
  return {
    number: issue.number,
    title: issue.title,
    type: issue.issueType?.name ?? null,
    parent: issue.parent?.number ?? null,
    openSubIssues: summary ? summary.total - summary.completed : 0,
    blockers: (issue.blockedBy?.nodes ?? []).map((node) =>
      node ? { number: node.number, repo: node.repository.nameWithOwner, open: isOpen(node.state) } : null,
    ),
    moreBlockers: issue.blockedBy?.pageInfo.hasNextPage ?? false,
    moreFields: issue.issueFieldValues?.pageInfo?.hasNextPage ?? false,
    fields,
  }
}

const isOpen = (state: string) => state.toUpperCase() === 'OPEN'

// The option id of the ready status, or an error naming the options the Project has.
function readyOption(rules: ReadyRules, field: StatusField | null | undefined): { field: string; option: string } {
  const { name, ready } = rules.status
  if (!field?.id) throw new NotOnBoard(`the Project has no single select field ${name}`)
  const option = field.options?.find((o) => sameName(o.name, ready))
  if (!option) {
    throw new NotOnBoard(
      `"${ready}" is not an option of ${name} (${(field.options ?? []).map((o) => o.name).join(', ')})`,
    )
  }
  return { field: field.id, option: option.id }
}

// The query that reads a page of the configured Project's items, with the status field.
export function firstStatusQuery(rules: ReadyRules): string {
  const root = rules.project.ownerType === 'user' ? 'user' : 'organization'
  return `query($owner:String!,$number:Int!,$after:String){ ${root}(login:$owner){ projectV2(number:$number){
    id ${STATUS_FIELD(rules)}
    items(first:100, after:$after){ pageInfo{ hasNextPage endCursor } nodes{ id isArchived ${STATUS_VALUE(rules)} ${itemFields(rules)}
      content{ __typename ... on Issue{ ${issueFields(rules)} } } } } } } }`
}

// The open issues of `repo` at the first status in one page GitHub answered, and the cursor of
// the next page, null at the last: the Project may be shared by an organization's
// repositories, and this configuration speaks for its own.
export function firstStatusPage(
  rules: ReadyRules,
  answer: Record<string, unknown>,
  repo: string,
): { found: ProjectIssue[]; after: string | null } {
  const root = rules.project.ownerType === 'user' ? 'user' : 'organization'
  const project = (
    answer[root] as
      | {
          projectV2: {
            id: string
            field?: StatusField | null
            items: {
              pageInfo: { hasNextPage: boolean; endCursor: string | null }
              nodes: Array<LiveValues & { content?: (LiveIssue & { __typename: string }) | null }>
            }
          } | null
        }
      | null
      | undefined
  )?.projectV2
  // A Project that does not exist, or one the token cannot see, reads as null.
  if (!project) throw new NotOnBoard(`no Project ${rules.project.number} of ${rules.project.owner}`)
  const where = readyOption(rules, project.field)
  const found: ProjectIssue[] = []
  for (const node of project.items.nodes) {
    const issue = node.content
    if (node.isArchived || issue?.__typename !== 'Issue' || !isOpen(issue.state)) continue
    if (!sameName(issue.repository.nameWithOwner, repo)) continue
    if (!sameName(node.status?.name ?? '', rules.status.initial)) continue
    const facts = factsOf(rules, issue, node)
    found.push({
      ...facts,
      verdict: assess(rules, facts, repo),
      target: { project: project.id, item: node.id, ...where },
    })
  }
  return { found, after: project.items.pageInfo.hasNextPage ? project.items.pageInfo.endCursor : null }
}

// The write that moves an item to the ready status.
export const MOVE_TO_READY = `mutation($project: ID!, $item: ID!, $field: ID!, $option: String!) {
      updateProjectV2ItemFieldValue(input: {
        projectId: $project, itemId: $item, fieldId: $field, value: { singleSelectOptionId: $option }
      }) { projectV2Item { id } }
    }`

// Who waits on `number`: the query, read with the repository's token, and its answer's reading.
export function waitingQuery(repo: string, number: number): { query: string; variables: Record<string, unknown> } {
  const [owner, name] = repo.split('/')
  return {
    query: `query($owner:String!,$name:String!,$number:Int!){ repository(owner:$owner,name:$name){ issue(number:$number){
      state blocking(first:100){ pageInfo{ hasNextPage } nodes{ number state repository{ nameWithOwner } } } } } }`,
    variables: { owner, name, number },
  }
}

export function waitingOf(answer: Record<string, unknown>, repo: string): WaitingOnIssue {
  const data = answer.repository as {
    issue: {
      state: string
      blocking: {
        pageInfo: { hasNextPage: boolean }
        nodes: Array<{ number: number; state: string; repository: { nameWithOwner: string } } | null>
      }
    }
  }
  const { issue } = data
  return {
    closed: !isOpen(issue.state),
    blocked: issue.blocking.nodes.flatMap((node) =>
      node && isOpen(node.state) && sameName(node.repository.nameWithOwner, repo) ? [node.number] : [],
    ),
    more: issue.blocking.pageInfo.hasNextPage,
  }
}

// One issue's facts, read with the repository's token (issueQuery), and its item on the configured
// Project, read with the Projects token (itemsQuery); issueOnBoardOf reads the two answers.
export function issueQuery(rules: ReadyRules, repo: string, number: number) {
  const [owner, name] = repo.split('/')
  return {
    query: `query($owner:String!,$name:String!,$number:Int!){ repository(owner:$owner,name:$name){ issue(number:$number){ ${issueFields(rules)} } } }`,
    variables: { owner, name, number } as Record<string, unknown>,
  }
}

export function itemsQuery(rules: ReadyRules, repo: string, number: number) {
  const [owner, name] = repo.split('/')
  return {
    query: `query($owner:String!,$name:String!,$number:Int!){ repository(owner:$owner,name:$name){ issue(number:$number){
        projectItems(first:50){ nodes{ id isArchived ${STATUS_VALUE(rules)} ${itemFields(rules)}
          project{ id number owner{ ... on Organization{ login } ... on User{ login } } ${STATUS_FIELD(rules)} } } } } } }`,
    variables: { owner, name, number } as Record<string, unknown>,
  }
}

export function issueOnBoardOf(
  issueAnswer: Record<string, unknown>,
  itemsAnswer: Record<string, unknown>,
  rules: ReadyRules,
  repo: string,
): IssueOnBoard {
  const issue = (issueAnswer.repository as { issue: LiveIssue }).issue
  const items = (
    itemsAnswer.repository as {
      issue: {
        projectItems: {
          nodes: Array<
            LiveValues & {
              project: { id: string; number: number; owner?: { login?: string } | null; field?: StatusField | null }
            }
          >
        }
      }
    }
  ).issue.projectItems.nodes
  const item = items.find(
    (node) =>
      !node.isArchived &&
      node.project.number === rules.project.number &&
      sameName(node.project.owner?.login ?? '', rules.project.owner),
  )
  const facts = factsOf(rules, issue, item ?? null)
  return {
    facts,
    verdict: assess(rules, facts, repo),
    status: item?.status?.name ?? null,
    target: item ? { project: item.project.id, item: item.id, ...readyOption(rules, item.project.field) } : null,
  }
}
