import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as TestConsole from 'effect/testing/TestConsole'
import type { CandidateConfig } from '../../ci/domain/candidate-config.ts'
import { ProjectConfigMemory } from '../../config/adapters/memory.ts'
import { appendRetro, retrospectiveBlock, retrospectiveRules } from '../../pull-request/domain/retrospective.ts'
import { RetroThreadMemory, type ThreadWorld } from '../adapters/memory.ts'
import { isCandidate, itemCount } from '../domain/append.ts'
import type { ThreadComment } from '../ports/retro-thread.ts'
import { type AddAsked, addItem, projectOf } from './add.ts'

const RULES = retrospectiveRules({})
const EMPTY = retrospectiveBlock(RULES)

// A project with a candidate, and one without.
const DATA = { delivery: { candidate: { prefix: 'candidate/' } } }
const NO_CANDIDATE = {}
const project = projectOf(DATA).candidate as { config: CandidateConfig; comment: string }
const config = project.config
// The comment the candidate automation opens a candidate with.
const OPENING = project.comment
const OPEN = [{ number: 80, headRefName: 'candidate/8' }]

// The thread in memory, with the candidate open unless the world says otherwise.
const thread = (comments: Record<number, ThreadComment[]> = {}, world: Omit<ThreadWorld, 'comments'> = {}) =>
  RetroThreadMemory({ repository: 'o/r', open: OPEN, ...world, comments })

// One run of `lntt retro add`: its failure, stdout and stderr.
const retro = (
  memory: ReturnType<typeof thread>,
  asked: Partial<AddAsked> & { label: string; item: string },
  data: Record<string, unknown> = DATA,
  invalid: string | null = null,
) =>
  Effect.gen(function* () {
    const failure = yield* Effect.flip(addItem({ dryRun: false, ...asked })).pipe(Effect.option)
    return {
      error: failure._tag === 'Some' ? failure.value.message : null,
      out: (yield* TestConsole.logLines).join('\n'),
    }
  }).pipe(
    Effect.provide(
      Layer.mergeAll(memory.layer, ProjectConfigMemory({ data, invalid }).layer, Layer.fresh(TestConsole.layer)),
    ),
  )

describe('isCandidate and itemCount', () => {
  it('a candidate is a branch named by delivery.candidate.prefix and a number', () => {
    assert.strictEqual(isCandidate(config, 'candidate/8'), true)
    assert.strictEqual(isCandidate(config, 'feat/candidate/8'), false)
    assert.strictEqual(isCandidate(null, 'candidate/8'), false)
  })

  it('an item is counted on its label line and as a sub-bullet', () => {
    const one = EMPTY.replace('- **Friction:**', '- **Friction:** x')
    assert.strictEqual(itemCount(one, 'Friction', 'x'), 1)
    assert.strictEqual(itemCount(appendRetro(one, 'Friction', 'x', RULES), 'Friction', 'x'), 2)
    assert.strictEqual(itemCount(EMPTY, 'Friction', 'x'), 0)
  })
})

describe('addItem', () => {
  it.effect('appends to the open candidate’s retrospective comment, edited in place, and says where', () =>
    Effect.gen(function* () {
      const t = thread({
        80: [
          { id: 5, body: 'Moved.' },
          { id: 7, body: OPENING },
        ],
      })
      const r = yield* retro(t, { label: 'friction', item: 'a CI run\n failed' })
      assert.deepStrictEqual(r, { error: null, out: 'retro: added under "Friction" on #80.' })
      assert.deepStrictEqual(t.asked, ['open o/r main candidate/'])
      assert.strictEqual(t.writes.length, 1, 'read again, the item is there: one write')
      assert.strictEqual(t.writes[0]?.what, 'update o/r 7')
      assert.ok(t.writes[0]?.body.startsWith('The retrospective of this candidate'))
      assert.match(t.writes[0]?.body ?? '', /- \*\*Friction:\*\* a CI run failed\n- \*\*To automate/)
    }),
  )

  it.effect('--pr names the pull request, and no candidate is looked for', () =>
    Effect.gen(function* () {
      const t = thread({ 12: [{ id: 9, body: EMPTY }] })
      const r = yield* retro(t, { pr: 12, label: 'rework', item: 'x' }, NO_CANDIDATE)
      assert.match(r.out, /on #12\./)
      assert.deepStrictEqual(t.asked, [])
      assert.strictEqual(t.writes[0]?.what, 'update o/r 9')
    }),
  )

  it.effect('--pr with no delivery.candidate and no retrospective comment: the empty block, with the item', () =>
    Effect.gen(function* () {
      const t = thread({ 12: [{ id: 3, body: 'Looks good.' }] })
      const r = yield* retro(t, { pr: 12, label: 'friction', item: 'x' }, NO_CANDIDATE)
      assert.strictEqual(r.out, 'retro: added under "Friction" on #12, in a new retrospective comment.')
      assert.deepStrictEqual(t.writes[0], { what: 'comment o/r #12', body: appendRetro(EMPTY, 'Friction', 'x', RULES) })
    }),
  )

  it.effect('a candidate with no retrospective comment gets one, with the item', () =>
    Effect.gen(function* () {
      const t = thread({ 80: [] })
      const r = yield* retro(t, { label: 'Friction', item: 'x' })
      assert.strictEqual(r.out, 'retro: added under "Friction" on #80, in a new retrospective comment.')
      assert.deepStrictEqual(t.writes[0], {
        what: 'comment o/r #80',
        body: appendRetro(OPENING, 'Friction', 'x', RULES),
      })
    }),
  )

  it.effect('an append another writer dropped is written again; one never kept is refused', () =>
    Effect.gen(function* () {
      const once = thread({ 80: [{ id: 7, body: EMPTY }] }, { lost: 1 })
      assert.strictEqual((yield* retro(once, { label: 'friction', item: 'x' })).error, null)
      assert.strictEqual(once.writes.length, 2)
      const never = thread({ 80: [{ id: 7, body: EMPTY }] }, { lost: 9 })
      const r = yield* retro(never, { label: 'friction', item: 'x' })
      assert.match(r.error ?? '', /^the item is not in the retrospective comment of #80 after 3 writes/)
      assert.strictEqual(never.writes.length, 3)
    }),
  )

  it.effect('a sub-bullet append another writer dropped is written again', () =>
    Effect.gen(function* () {
      const first = EMPTY.replace('- **Friction:**', '- **Friction:** first')
      const t = thread({ 80: [{ id: 7, body: first }] }, { lost: 1 })
      yield* retro(t, { label: 'friction', item: 'second' })
      assert.strictEqual(t.writes.length, 2)
      assert.match(t.writes[1]?.body ?? '', /:\*\*\n {2}- first\n {2}- second\n/)
    }),
  )

  it.effect('an item already in the comment, dropped once, is still written again', () =>
    Effect.gen(function* () {
      const had = EMPTY.replace('- **Friction:**', '- **Friction:** x')
      const t = thread({ 80: [{ id: 7, body: had }] }, { lost: 1 })
      yield* retro(t, { label: 'friction', item: 'x' })
      assert.strictEqual(t.writes.length, 2)
    }),
  )

  it.effect('two comments created at once: the item goes into the first, the retrospective one', () =>
    Effect.gen(function* () {
      let listed: ThreadComment[] = []
      const t = thread(
        {},
        {
          read: () => listed,
          wrote: ({ what, body }) => {
            if (what.startsWith('comment'))
              listed = [
                { id: 50, body: EMPTY },
                { id: 51, body },
              ]
            if (what.startsWith('update'))
              listed = [
                { id: 50, body },
                { id: 51, body: '' },
              ]
          },
          lost: 9,
        },
      )
      const r = yield* retro(t, { label: 'friction', item: 'x' })
      assert.strictEqual(r.error, null)
      assert.notMatch(r.out, /new retrospective comment/, 'the item is in the comment another run created')
      assert.deepStrictEqual(
        t.writes.map((w) => w.what),
        ['comment o/r #80', 'update o/r 50'],
      )
    }),
  )

  it.effect('a comment gone between two passes: the new one is judged on its own count', () =>
    Effect.gen(function* () {
      const had = EMPTY.replace('- **Friction:**', '- **Friction:** x')
      const reads: ThreadComment[][] = [[{ id: 7, body: had }], []]
      let listed: ThreadComment[] = []
      const t = thread(
        {},
        {
          read: () => reads.shift() ?? listed,
          wrote: ({ what, body }) => {
            if (what.startsWith('comment')) listed = [{ id: 9, body }]
          },
          lost: 9,
        },
      )
      const r = yield* retro(t, { label: 'friction', item: 'x' })
      assert.strictEqual(r.error, null)
      assert.match(r.out, /in a new retrospective comment/)
      assert.deepStrictEqual(
        t.writes.map((w) => w.what),
        ['update o/r 7', 'comment o/r #80'],
      )
    }),
  )

  it.effect('a dry run writes once, reads nothing back, and says it would add', () =>
    Effect.gen(function* () {
      const t = thread({ 80: [{ id: 7, body: EMPTY }] }, { lost: 9 })
      const r = yield* retro(t, { label: 'friction', item: 'x', dryRun: true })
      assert.deepStrictEqual(r, { error: null, out: 'retro: would add under "Friction" on #80.' })
      assert.strictEqual(t.writes.length, 1, 'the adapter says the write; nothing is read back')
    }),
  )

  it.effect('a comment with the start marker and no end marker is refused, nothing written', () =>
    Effect.gen(function* () {
      const t = thread({ 80: [{ id: 7, body: '<!-- retro:start -->\n- **Friction:**' }] })
      const r = yield* retro(t, { label: 'friction', item: 'x' })
      assert.match(r.error ?? '', /no <!-- retro:start --> … <!-- retro:end --> block/)
      assert.deepStrictEqual(t.writes, [])
    }),
  )

  it.effect('no open candidate: refused, naming --pr, nothing written', () =>
    Effect.gen(function* () {
      const t = thread({}, { open: [{ number: 9, headRefName: 'feat/candidate/9' }] })
      const r = yield* retro(t, { label: 'friction', item: 'x' })
      assert.match(r.error ?? '', /no open candidate \(candidate\/<N> into main\): give the pull request with --pr <n>/)
      const none = yield* retro(t, { label: 'friction', item: 'x' }, NO_CANDIDATE)
      assert.match(none.error ?? '', /no open candidate \(no delivery.candidate\)/)
      assert.deepStrictEqual(t.writes, [])
    }),
  )

  it.effect('the lowest open candidate is the one written to', () =>
    Effect.gen(function* () {
      const open = [
        { number: 91, headRefName: 'candidate/10' },
        { number: 80, headRefName: 'candidate/8' },
      ]
      const t = thread({ 80: [{ id: 7, body: EMPTY }], 91: [{ id: 8, body: EMPTY }] }, { open })
      assert.match((yield* retro(t, { label: 'friction', item: 'x' })).out, /on #80\./)
    }),
  )

  it.effect('an unknown label, an empty item, or a configuration refused stops before GitHub is asked', () =>
    Effect.gen(function* () {
      const t = thread()
      const label = yield* retro(t, { label: 'cost', item: 'x' })
      assert.match(label.error ?? '', /^no label "cost": one of Friction, To automate/)
      assert.match((yield* retro(t, { label: 'friction', item: ' \n' })).error ?? '', /empty/)
      const refused = yield* retro(t, { label: 'friction', item: 'x' }, {}, 'delivery must be an object')
      assert.strictEqual(refused.error, 'delivery must be an object')
      assert.deepStrictEqual(t.writes, [])
      assert.deepStrictEqual(t.asked, [])
    }),
  )
})
