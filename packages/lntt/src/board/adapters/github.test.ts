// BoardStoreGitHub against GitHub itself, on a sandbox: a Project v2 of an organization and a
// repository whose issues are on it (docs/adr/lntt-architecture.md#tests, the level `adapters`).
// It runs where the sandbox is configured, in CI, and skips saying so elsewhere:
//
//   LNTT_SANDBOX_PROJECT   <organization>/<number> of the Project, with a single select Status
//                          whose options include Todo and Ready
//   LNTT_SANDBOX_REPO      <owner>/<name> of the repository whose issues are on it
//   LNTT_SANDBOX_ADMIN     set when the token administers the organization (admin:org): the issue
//                          types are written too
//   GH_TOKEN               read by gh: project, repo, read:org
//
// Every write is undone by a finalizer, whether the test passes or fails, so the sandbox is left
// as it was found. A field and an issue type named "lntt sandbox" are created on the first run, if
// missing, and kept for the next.

import { env } from 'node:process'
import * as NodeFileSystem from '@effect/platform-node-shared/NodeFileSystem'
import * as NodePath from '@effect/platform-node-shared/NodePath'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import { GhLive } from '../../gh/gh.ts'
import { SpawnerLive } from '../../spawner.ts'
import type { BoardRef, BoardState, LiveOption } from '../domain/plan.ts'
import { readyRules } from '../domain/ready.ts'
import { BoardStore } from '../ports/board-store.ts'
import { BoardStoreGitHub } from './github.ts'

const SANDBOX = 'lntt sandbox'

// The sandbox the environment names, or why there is none.
const sandbox = (() => {
  const project = /^([^/\s]+)\/(\d+)$/.exec(env.LNTT_SANDBOX_PROJECT ?? '')
  const repository = env.LNTT_SANDBOX_REPO
  if (!project || !repository) {
    return null
  }
  const ref: BoardRef = { owner: project[1] as string, ownerType: 'organization', number: Number(project[2]) }
  return { ref, repository, admin: Boolean(env.LNTT_SANDBOX_ADMIN) }
})()

// A program on the port, over gh and GitHub.
const onGitHub = <A>(program: Effect.Effect<A, unknown, BoardStore>) =>
  Effect.runPromise(
    program.pipe(
      Effect.provide(
        BoardStoreGitHub({ repository: sandbox?.repository as string }).pipe(
          Layer.provide(GhLive),
          Layer.provide(Layer.mergeAll(SpawnerLive, NodeFileSystem.layer, NodePath.layer)),
        ),
      ),
    ),
  )

const field = (state: BoardState, name: string) => state.fields.find((f) => f.name === name)

describe('BoardStoreGitHub on GitHub', () => {
  it('reads the Project of the sandbox, with its Status and its options', async (t) => {
    if (!sandbox) return t.skip('no GitHub sandbox: LNTT_SANDBOX_PROJECT and LNTT_SANDBOX_REPO name one, in CI')
    const state = await onGitHub(Effect.flatMap(BoardStore, (store) => store.read(sandbox.ref)))
    expect(state.url).toMatch(/^https:\/\/github\.com\/orgs\//)
    expect(state.issueTypes).not.toBeNull()
    expect(field(state, 'Status')?.options?.map((o) => o.name)).toEqual(expect.arrayContaining(['Todo', 'Ready']))
  })

  it('renames a field and puts the name back, keeping its id', async (t) => {
    if (!sandbox) return t.skip('no GitHub sandbox: LNTT_SANDBOX_PROJECT and LNTT_SANDBOX_REPO name one, in CI')
    const ids = await onGitHub(
      Effect.gen(function* () {
        const store = yield* BoardStore
        let state = yield* store.read(sandbox.ref)
        if (!field(state, SANDBOX)) {
          yield* store.apply(state, { kind: 'createField', key: 'sandbox', name: SANDBOX, dataType: 'TEXT' })
          state = yield* store.read(sandbox.ref)
        }
        const before = field(state, SANDBOX)
        if (!before) return yield* Effect.die(`no field ${SANDBOX} after creating it`)
        const renamed = `${SANDBOX} (renamed)`
        const after = yield* store
          .apply(state, { kind: 'renameField', fieldId: before.id, from: SANDBOX, to: renamed })
          .pipe(
            Effect.andThen(store.read(sandbox.ref)),
            Effect.ensuring(
              Effect.ignore(
                store.apply(state, { kind: 'renameField', fieldId: before.id, from: renamed, to: SANDBOX }),
              ),
            ),
          )
        return { before: before.id, renamed: field(after, renamed)?.id }
      }),
    )
    expect(ids.renamed).toBe(ids.before)
  })

  it('adds an option to Status with every existing one kept by its id, then writes the options back', async (t) => {
    if (!sandbox) return t.skip('no GitHub sandbox: LNTT_SANDBOX_PROJECT and LNTT_SANDBOX_REPO name one, in CI')
    const result = await onGitHub(
      Effect.gen(function* () {
        const store = yield* BoardStore
        const state = yield* store.read(sandbox.ref)
        const status = field(state, 'Status')
        if (!status?.options) return yield* Effect.die('no single select Status on the sandbox')
        const options: LiveOption[] = status.options
        const update = (next: (LiveOption | Omit<LiveOption, 'id'>)[]) =>
          store.apply(state, {
            kind: 'updateOptions',
            key: 'status',
            fieldId: status.id,
            name: 'Status',
            changes: [],
            options: next,
          })
        const after = yield* update([...options, { name: SANDBOX, color: 'GRAY', description: '' }]).pipe(
          Effect.andThen(store.read(sandbox.ref)),
          Effect.ensuring(Effect.ignore(update(options))),
        )
        const counts = yield* store.countHolders(after, [{ field: 'Status', option: SANDBOX }])
        return { options, after: field(after, 'Status')?.options ?? [], held: [...counts.values()] }
      }),
    )
    for (const option of result.options) {
      expect(result.after.find((o) => o.id === option.id)?.name).toBe(option.name)
    }
    expect(result.after.map((o) => o.name)).toContain(SANDBOX)
    expect(result.held).toEqual([0])
  })

  it("lists the repository's issues at the first status, and moves one to Ready and back", async (t) => {
    if (!sandbox) return t.skip('no GitHub sandbox: LNTT_SANDBOX_PROJECT and LNTT_SANDBOX_REPO name one, in CI')
    const rules = readyRules({
      board: {
        github: { project: sandbox.ref },
        fields: { status: { name: 'Status', type: 'singleSelect', options: ['Todo', 'Ready'] } },
      },
    })
    if (!rules) throw new Error('the sandbox rules do not read')
    const moved = await onGitHub(
      Effect.gen(function* () {
        const store = yield* BoardStore
        expect(yield* store.repository).toBe(sandbox.repository)
        const issues = yield* store.atFirstStatus(rules, sandbox.repository)
        const first = issues[0]
        if (!first) return null
        const state = yield* store.read(sandbox.ref)
        const todo = field(state, 'Status')?.options?.find((o) => o.name === 'Todo')
        if (!todo) return yield* Effect.die('no option Todo on Status')
        const after = yield* store
          .moveToReady(first.target)
          .pipe(
            Effect.andThen(store.atFirstStatus(rules, sandbox.repository)),
            Effect.ensuring(Effect.ignore(store.moveToReady({ ...first.target, option: todo.id }))),
          )
        return { number: first.number, still: after.some((issue) => issue.number === first.number) }
      }),
    )
    if (moved === null) return t.skip(`no issue of ${sandbox.repository} at Todo on the sandbox's Project`)
    expect(moved.still).toBe(false)
  })

  it('renames and describes an issue type, then puts both back', async (t) => {
    if (!sandbox) return t.skip('no GitHub sandbox: LNTT_SANDBOX_PROJECT and LNTT_SANDBOX_REPO name one, in CI')
    if (!sandbox.admin) return t.skip('the token does not administer the organization: LNTT_SANDBOX_ADMIN says it does')
    const result = await onGitHub(
      Effect.gen(function* () {
        const store = yield* BoardStore
        let state = yield* store.read(sandbox.ref)
        const find = (s: BoardState) => s.issueTypes?.find((type) => type.name === SANDBOX)
        if (!find(state)) {
          yield* store.apply(state, { kind: 'createIssueType', name: SANDBOX, description: 'lntt adapter tests' })
          state = yield* store.read(sandbox.ref)
        }
        const type = find(state)
        if (!type) return yield* Effect.die(`no issue type ${SANDBOX} after creating it`)
        const renamed = `${SANDBOX} renamed`
        const description = type.description ?? ''
        const after = yield* store
          .apply(state, { kind: 'renameIssueType', id: type.id, from: SANDBOX, to: renamed })
          .pipe(
            Effect.andThen(
              store.apply(state, { kind: 'describeIssueType', id: type.id, name: renamed, description: 'renamed' }),
            ),
            Effect.andThen(store.read(sandbox.ref)),
            Effect.ensuring(
              Effect.ignore(
                store
                  .apply(state, { kind: 'renameIssueType', id: type.id, from: renamed, to: SANDBOX })
                  .pipe(
                    Effect.andThen(
                      store.apply(state, { kind: 'describeIssueType', id: type.id, name: SANDBOX, description }),
                    ),
                  ),
              ),
            ),
          )
        return after.issueTypes?.find((t) => t.id === type.id)
      }),
    )
    expect(result?.name).toBe(`${SANDBOX} renamed`)
    expect(result?.description).toBe('renamed')
  })
})
