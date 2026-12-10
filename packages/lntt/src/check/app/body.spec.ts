import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { RETRO_START } from '../../pull-request/domain/retrospective.ts'
import { type CheckWorld, checkWorld } from '../../testing/check.ts'
import { type BodySource, bodyArea, readBody } from './body.ts'

const RULES = { delivery: { candidate: { prefix: 'candidate/' } } }
const BLOCK = `${RETRO_START}\n- **Friction:** none\n<!-- retro:end -->\n`

describe('the body lntt check reads', () => {
  const read = (source: BodySource, world: CheckWorld) =>
    readBody(source, RULES).pipe(Effect.provide(checkWorld(world).layer))

  it.effect('is the one given on stdin, of the pull request named, or of the current branch', () =>
    Effect.gen(function* () {
      const pulls = {
        7: { body: 'seven', headRefName: 'feat/7/x' },
        12: { body: null, headRefName: 'feat/12/y' },
      }
      assert.deepStrictEqual(yield* read('stdin', { stdin: 'piped' }), { text: 'piped', from: 'stdin' })
      assert.deepStrictEqual(yield* read({ pr: 12 }, { pulls }), { text: '', from: 'pull request #12' })
      assert.deepStrictEqual(yield* read({}, { pulls, current: 7 }), {
        text: 'seven',
        from: "the current branch's pull request",
      })
    }),
  )

  it.effect("a candidate's block is read from its retrospective comment, not its body", () =>
    Effect.gen(function* () {
      const candidate = { body: 'rebuilt at every squash', headRefName: 'candidate/15' }
      const comments = [
        { id: 1, body: 'hello' },
        { id: 2, body: BLOCK },
      ]
      assert.deepStrictEqual(yield* read({ pr: 15 }, { pulls: { 15: { ...candidate, comments } } }), {
        text: BLOCK,
        from: 'the retrospective comment of candidate #15',
      })
      assert.deepStrictEqual(yield* read({ pr: 15 }, { pulls: { 15: candidate } }), {
        text: '',
        from: 'the comments of candidate #15',
      })
    }),
  )

  it.effect('a friction of the batch that names a finding is no finding the candidate lists', () =>
    Effect.gen(function* () {
      const text = BLOCK.replace('** none', '**\n  - f31 was never accepted')
      const results = yield* bodyArea('-', { root: '/repo', data: {} }, { text, from: 'x' }).pipe(
        Effect.provide(checkWorld({}).layer),
      )
      assert.strictEqual(results.find((r) => r.check === 'findings')?.status, 'PASS')
    }),
  )
})

describe('lntt check body', () => {
  const area = (check: string | undefined, texts: Record<string, string> = {}) =>
    bodyArea(check, { root: '/repo', data: {} }, { text: BLOCK, from: 'stdin' }).pipe(
      Effect.map((results) => results.map((r) => `${r.status} ${r.check} ${r.message}`)),
      Effect.provide(checkWorld({ texts }).layer),
    )

  it.effect('alone checks the body and the template, - the body alone', () =>
    Effect.gen(function* () {
      const checks = (found: string[]) => [
        ...new Set(found.map((line) => line.split(' ')[line.startsWith('NOT RUN') ? 2 : 1])),
      ]
      assert.deepStrictEqual(checks(yield* area(undefined)), ['retrospective', 'findings', 'template'])
      const piped = yield* area('-')
      assert.ok(
        piped.every((line) => /^\S+ (retrospective|findings) stdin: /.test(line)),
        piped.join('\n'),
      )
    }),
  )

  it.effect('the template must hold the block lntt pr block prints; none is NOT RUN', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* area('template'), ['NOT RUN template no pull request template'])
      assert.deepStrictEqual(yield* area('template', { '.github/pull_request_template.md': '## Why\n' }), [
        'FAIL template no retrospective block: paste what pnpm exec lntt pr block prints',
      ])
    }),
  )
})
