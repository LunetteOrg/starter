import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import type * as Layer from 'effect/Layer'
import { Gh, GhError } from '../../platform/gh.ts'
import { CandidateBoard } from '../ports/candidate-board.ts'
import { BOARD_MUTATION, CandidateBoardGitHub } from './candidate-board-github.ts'

const ISSUE = { repo: 'o/r', number: 69 }
const MOVE = { project: 'P', item: 'I', field: 'F', option: 'rel' }

// The Projects token's gh, answering `said` or refusing with it.
const projects = (said: unknown, refuse = false) => {
  const calls: { args: string[]; write: boolean }[] = []
  const gh = Gh.over((args, { write } = {}) =>
    Effect.suspend(() => {
      calls.push({ args, write: write === true })
      return refuse
        ? Effect.fail(new GhError({ args, output: String(said) }))
        : Effect.succeed(write ? '{}' : JSON.stringify(said))
    }),
  )
  return { calls, layer: CandidateBoardGitHub(gh) }
}
const answer = (...nodes: unknown[]) => ({ data: { repository: { issue: { projectItems: { nodes } } } } })
const entries = Effect.flatMap(CandidateBoard, (board) => board.entries(ISSUE))
const move = Effect.flatMap(CandidateBoard, (board) => board.move(MOVE))

const OPTIONS = [{ id: 'rel', name: 'In release' }]
const NODE = { id: 'I', project: { id: 'P', title: 'Roadmap', field: { id: 'F', options: OPTIONS } } }

describe('CandidateBoardGitHub', () => {
  it.effect("an issue's items, each with its project's Status field and the option it is at", () => {
    const p = projects(
      answer({ ...NODE, fieldValueByName: { optionId: 'rel' } }, NODE, {
        id: 'J',
        fieldValueByName: null,
        project: { id: 'Q', title: 'Bare', field: {} },
      }),
    )
    const entry = { item: 'I', project: 'P', title: 'Roadmap', field: 'F', options: OPTIONS }
    return Effect.gen(function* () {
      assert.deepStrictEqual(yield* entries, [
        { ...entry, current: 'rel' },
        { ...entry, current: undefined },
        { item: 'J', project: 'Q', title: 'Bare', field: null, options: [], current: undefined },
      ])
      assert.deepStrictEqual(p.calls[0]?.args.slice(4), ['-f', 'owner=o', '-f', 'name=r', '-F', 'number=69'])
      assert.strictEqual(p.calls[0]?.write, false)
    }).pipe(Effect.provide(p.layer))
  })

  it.effect('a move is one write of the four ids', () => {
    const p = projects({})
    return Effect.gen(function* () {
      yield* move
      const fields = ['-f', 'project=P', '-f', 'item=I', '-f', 'field=F', '-f', 'option=rel']
      assert.deepStrictEqual(p.calls, [
        { args: ['api', 'graphql', '-f', `query=${BOARD_MUTATION}`, ...fields], write: true },
      ])
    }).pipe(Effect.provide(p.layer))
  })

  it.effect('an answer of another shape, an id missing included, fails the whole read of the issue', () =>
    Effect.gen(function* () {
      for (const [said, why] of [
        [{}, /an answer of another shape/],
        [answer({ id: 'I', project: null }), /an answer of another shape/],
        [answer(NODE, { ...NODE, project: { ...NODE.project, id: undefined } }), /\(an id that is undefined\)$/],
      ] as const) {
        const error = yield* Effect.flip(entries).pipe(Effect.provide(projects(said).layer))
        assert.strictEqual(error._tag, 'CandidateBoardFailed')
        assert.match(error.message, /^the projects of #69: /)
        assert.match(error.message, why)
      }
    }),
  )

  it.effect('a token GitHub refuses is a refusal, reading or writing; any other error is a failure', () =>
    Effect.gen(function* () {
      for (const [said, tag] of [
        ['Resource not accessible by integration', 'CandidateBoardRefused'],
        ['Resource not accessible by personal access token', 'CandidateBoardRefused'],
        ['API rate limit exceeded', 'CandidateBoardFailed'],
        ['socket hang up', 'CandidateBoardFailed'],
      ] as const) {
        for (const call of [Effect.asVoid(entries), move]) {
          const error = yield* Effect.flip(call).pipe(Effect.provide(projects(said, true).layer))
          assert.deepStrictEqual([error._tag, error.message], [tag, `gh api graphql failed: ${said}`])
        }
      }
    }),
  )

  it.effect('without the Projects token no board is reachable, and nothing is asked', () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* CandidateBoard).reachable, false)
      assert.strictEqual((yield* Effect.flip(move))._tag, 'CandidateBoardRefused')
    }).pipe(Effect.provide(CandidateBoardGitHub(null as Layer.Layer<Gh> | null))),
  )
})
