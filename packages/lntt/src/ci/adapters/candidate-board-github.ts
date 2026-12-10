// CandidateBoardGitHub: the Projects an issue is on (../ports/candidate-board.ts), on GitHub,
// through the Projects token's client, `projects`; null when the run has none.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { Gh, type GhError, NOT_PERMITTED } from '../../platform/gh.ts'
import type { BoardEntry } from '../domain/board-entry.ts'
import { CandidateBoard, CandidateBoardFailed, CandidateBoardRefused } from '../ports/candidate-board.ts'

const BOARD_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) {
      projectItems(first: 50) {
        nodes {
          id
          fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { optionId } }
          project {
            id
            title
            field(name: "Status") { ... on ProjectV2SingleSelectField { id options { id name } } }
          }
        }
      }
    }
  }
}`

// The write that sets an item's status; scripts/upstream-issue.mts sends it too.
export const BOARD_MUTATION = `mutation($project: ID!, $item: ID!, $field: ID!, $option: String!) {
  updateProjectV2ItemFieldValue(input: {
    projectId: $project, itemId: $item, fieldId: $field, value: { singleSelectOptionId: $option }
  }) { projectV2Item { id } }
}`

// An issue's item on a Project in the answer to BOARD_QUERY.
interface ProjectItemNode {
  id: string
  fieldValueByName?: { optionId?: string } | null
  project: { id: string; title: string; field?: { id?: string; options?: Array<{ id: string; name: string }> } | null }
}

// A GraphQL id as GitHub gives it: a string, never empty; anything else is a shape to refuse
// before it reaches a write.
const id = (value: unknown): string => {
  if (typeof value !== 'string' || value === '') throw new Error(`an id that is ${JSON.stringify(value)}`)
  return value
}

const entriesOf = (answer: Record<string, unknown>): BoardEntry[] =>
  (
    answer as { repository: { issue: { projectItems: { nodes: ProjectItemNode[] } } } }
  ).repository.issue.projectItems.nodes.map((node) => ({
    item: id(node.id),
    project: id(node.project.id),
    title: String(node.project.title),
    field: node.project.field?.id ? id(node.project.field.id) : null,
    options: (node.project.field?.options ?? []).map((o) => ({ id: id(o.id), name: String(o.name) })),
    current: node.fieldValueByName?.optionId,
  }))

const refusedOrFailed = ({ message }: GhError) =>
  NOT_PERMITTED.test(message) ? new CandidateBoardRefused({ message }) : new CandidateBoardFailed({ message })

export const CandidateBoardGitHub = <E, R>(projects: Layer.Layer<Gh, E, R> | null) =>
  Layer.effect(CandidateBoard)(
    Effect.gen(function* () {
      const gh = projects === null ? null : yield* Gh.pipe(Effect.provide(projects))
      const send = (query: string, variables: Record<string, unknown>) =>
        gh === null
          ? Effect.fail(new CandidateBoardRefused({ message: 'no token with the Projects permission' }))
          : Effect.mapError(gh.graphqlFields(query, variables), refusedOrFailed)
      return CandidateBoard.of({
        reachable: gh !== null,
        entries: ({ repo, number }) => {
          const [owner, name] = repo.split('/')
          return Effect.flatMap(send(BOARD_QUERY, { owner, name, number }), (answer) =>
            Effect.try({
              try: () => entriesOf(answer),
              catch: (error) =>
                new CandidateBoardFailed({
                  message: `the projects of #${number}: an answer of another shape (${(error as Error).message})`,
                }),
            }),
          )
        },
        move: ({ project, item, field, option }) =>
          Effect.asVoid(send(BOARD_MUTATION, { project, item, field, option })),
      })
    }),
  )
