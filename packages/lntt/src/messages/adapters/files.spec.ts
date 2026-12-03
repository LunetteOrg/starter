import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as TestClock from 'effect/testing/TestClock'
import { answer, DIR, mailboxWorld, pending, recordStarted, send, sent, startedBy } from '../../testing/messages.ts'

// MailboxFiles on a file system in memory: the files a message, an answer and a marker are.

// Local time, as `date +%Y%m%d-%H%M%S` writes it in the files already in use.
const AT = new Date('2026-10-17T10:15:00').getTime()
const world = () => mailboxWorld()

const refused = <A, E extends { message: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.flip(effect), (error) => error.message)

describe('sending', () => {
  it.effect('writes <YYYYMMDD-HHMMSS>-<topic>.md in the role directory, the question as the body', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* TestClock.setTime(AT)
      const sent = yield* send('coordinator', 'May I start #89 now?\nIt is independent.', { topic: 'start-89' })
      assert.strictEqual(sent.id, '20261017-101500-start-89')
      assert.strictEqual(sent.path, `${DIR}/to-coordinator/20261017-101500-start-89.md`)
      assert.strictEqual(w.fs.text(sent.path), 'May I start #89 now?\nIt is independent.\n')
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('the topic comes from the first words of the question when none is given', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* TestClock.setTime(AT)
      const sent = yield* send('orchestrator', 'Is the ADR level a decision for the person?')
      assert.strictEqual(sent.id, '20261017-101500-adr-level-decision-person')
    }).pipe(Effect.provide(w.layer))
  })

  it.effect(
    'two messages in the same second on one topic do not overwrite each other, and no temporary file is left',
    () => {
      const w = world()
      return Effect.gen(function* () {
        yield* TestClock.setTime(AT)
        const first = yield* send('coordinator', 'one', { topic: 't' })
        const second = yield* send('coordinator', 'two', { topic: 't' })
        assert.deepStrictEqual([first.id, second.id], ['20261017-101500-t', '20261017-101500-t-2'])
        assert.strictEqual(w.fs.text(first.path), 'one\n')
        assert.strictEqual(w.fs.text(second.path), 'two\n')
        assert.deepStrictEqual(w.names(`${DIR}/to-coordinator`), ['20261017-101500-t-2.md', '20261017-101500-t.md'])
      }).pipe(Effect.provide(w.layer))
    },
  )

  it.effect('a question with nothing to slug still gets a topic', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* TestClock.setTime(AT)
      assert.strictEqual((yield* send('coordinator', '？？？')).id, '20261017-101500-message')
      assert.strictEqual((yield* send('coordinator', '??? !!!')).id, '20261017-101500-message-2')
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('an empty question, a topic that is not a slug and a role that is none are refused', () => {
    const w = world()
    return Effect.gen(function* () {
      assert.match(yield* refused(send('coordinator', '  \n')), /empty/)
      assert.match(yield* refused(send('coordinator', 'q', { topic: '../x' })), /topic/)
      assert.match(yield* refused(send('boss', 'q')), /orchestrator, coordinator or child, not boss/)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('to the orchestrator or a coordinator, the issue tags the topic and the role directory stays', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* TestClock.setTime(AT)
      const up = yield* send('orchestrator', 'May I push?', { topic: 'push', issue: 84 })
      assert.deepStrictEqual(
        [up.id, up.topic, up.path],
        ['20261017-101500-issue-84-push', 'issue-84-push', `${DIR}/to-orchestrator/20261017-101500-issue-84-push.md`],
      )
      const side = yield* send('coordinator', 'q', { topic: 'order', issue: 84, theme: 'alpha' })
      assert.strictEqual(side.path, `${DIR}/to-coordinator-alpha/20261017-101500-issue-84-order.md`)
      // Not tagged twice.
      assert.strictEqual(
        (yield* send('orchestrator', 'q', { topic: 'issue-84-push', issue: 84 })).topic,
        'issue-84-push',
      )
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('the topic drawn from the question is cut to 40 characters before the issue tags it', () => {
    const w = world()
    return Effect.gen(function* () {
      const question = 'Which of the two pull requests of the theme merges first, the CLI or the docs?'
      const plain = yield* send('orchestrator', question)
      const tagged = yield* send('orchestrator', question, { issue: 84 })
      assert.strictEqual(tagged.topic, `issue-84-${plain.topic}`)
      assert.ok(plain.topic.length <= 40)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('to a child, the issue names its directory and leaves the topic as it is', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* TestClock.setTime(AT)
      const sent = yield* send('child', 'q', { topic: 'hint', issue: 84 })
      assert.strictEqual(sent.topic, 'hint')
      assert.strictEqual(sent.path, `${DIR}/to-child-84/20261017-101500-hint.md`)
    }).pipe(Effect.provide(w.layer))
  })
})

describe('answering', () => {
  it.effect('writes <id>.answer.md next to the message, wherever the message is, its id with or without .md', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* TestClock.setTime(AT)
      const child = yield* send('child', 'q', { topic: 't', issue: 84 })
      const written = yield* answer(child.id, 'yes')
      assert.strictEqual(written, `${DIR}/to-child-84/20261017-101500-t.answer.md`)
      assert.strictEqual(w.fs.text(written), 'yes\n')
      const up = yield* send('orchestrator', 'q', { topic: 't', issue: 84 })
      assert.strictEqual(yield* answer(up.id, 'yes'), `${DIR}/to-orchestrator/${up.id}.answer.md`)
      const side = yield* send('coordinator', 'q', { topic: 'u' })
      assert.strictEqual(yield* answer(`${side.id}.md`, 'ok'), `${DIR}/to-coordinator/${side.id}.answer.md`)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('an id that names no message, or an answer, is refused; answering twice keeps the first answer', () => {
    const w = world()
    return Effect.gen(function* () {
      assert.match(yield* refused(answer('20261017-000000-none', 'x')), /no message/)
      const sent = yield* send('coordinator', 'q', { topic: 't' })
      assert.match(yield* refused(answer(`${sent.id}.answer`, 'x')), /no message/)
      yield* answer(sent.id, 'first')
      assert.match(yield* refused(answer(sent.id, 'second')), /already answered/)
      assert.deepStrictEqual(w.names(`${DIR}/to-coordinator`), [`${sent.id}.answer.md`, `${sent.id}.md`])
      assert.strictEqual(w.fs.text(`${DIR}/to-coordinator/${sent.id}.answer.md`), 'first\n')
      assert.match(yield* refused(answer(sent.id, ' ')), /empty/)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('an id in two directories is ambiguous', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* w.fs.put(`${DIR}/to-coordinator/20261017-101500-t.md`, 'q\n')
      yield* w.fs.put(`${DIR}/to-orchestrator/20261017-101500-t.md`, 'q\n')
      assert.match(yield* refused(answer('20261017-101500-t', 'x')), /more than one/)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('an id that is not a message name, or that climbs out of the mailbox, is refused', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* w.fs.put(`${DIR}/to-coordinator/20261017-101500-a.md`, 'q\n')
      yield* w.fs.put(`${DIR}/outside.md`, 'q\n')
      yield* w.fs.put(`${DIR}/x/20261017-101500-t.md`, 'q\n')
      for (const id of ['../outside', '../x/20261017-101500-t', '../x/20261017-101500-t.md']) {
        assert.match(yield* refused(answer(id, 'x')), /no message/)
      }
      assert.strictEqual(w.fs.text(`${DIR}/outside.answer.md`), undefined)
      assert.strictEqual(w.fs.text(`${DIR}/x/20261017-101500-t.answer.md`), undefined)
    }).pipe(Effect.provide(w.layer))
  })
})

describe('a message already sent', () => {
  it.effect('is found by its id with its role, in a child’s directory too', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* TestClock.setTime(AT)
      const message = yield* send('child', 'Try X', { topic: 'hint', issue: 84 })
      assert.deepStrictEqual(yield* sent(message.id), { ...message, to: 'child' })
      assert.match(yield* refused(sent('20261017-000000-none')), /no message 20261017-000000-none/)
    }).pipe(Effect.provide(w.layer))
  })
})

describe('the inbox', () => {
  it.effect('lists the unanswered messages of a role, oldest first', () => {
    const w = world()
    return Effect.gen(function* () {
      const a = yield* send('coordinator', 'first', { topic: 'a' })
      yield* TestClock.adjust('5 seconds')
      const b = yield* send('coordinator', 'second', { topic: 'b' })
      yield* TestClock.adjust('5 seconds')
      const c = yield* send('coordinator', 'third', { topic: 'c' })
      yield* send('orchestrator', 'not mine', { topic: 'x' })
      yield* answer(b.id, 'done')
      assert.deepStrictEqual(
        (yield* pending('coordinator')).map((m) => [m.id, m.question]),
        [
          [a.id, 'first'],
          [c.id, 'third'],
        ],
      )
      assert.deepStrictEqual(yield* pending('child'), [], 'empty when the directory does not exist yet')
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('reads messages written by hand: any text, no trailing newline; notes are not messages', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* w.fs.put(`${DIR}/to-coordinator/20261015-090000-hand-written.md`, 'Question\nover two lines')
      yield* w.fs.put(`${DIR}/to-coordinator/notes.md`, 'not a message')
      const listed = yield* pending('coordinator')
      assert.deepStrictEqual(
        listed.map((m) => [m.question, m.topic]),
        [['Question\nover two lines', 'hand-written']],
      )
    }).pipe(Effect.provide(w.layer))
  })

  it.effect(
    'a message tagged with an issue is in the orchestrator’s and the coordinator’s inbox; a child’s is its own',
    () => {
      const w = world()
      return Effect.gen(function* () {
        yield* send('orchestrator', 'up', { topic: 'limit', issue: 84 })
        yield* send('coordinator', 'side', { topic: 'limit', issue: 84, theme: 'alpha' })
        yield* send('child', 'for 84', { topic: 'a', issue: 84 })
        yield* send('child', 'for 89', { topic: 'b', issue: 89 })
        assert.deepStrictEqual(
          (yield* pending('orchestrator')).map((m) => [m.topic, m.question]),
          [['issue-84-limit', 'up']],
        )
        assert.deepStrictEqual(
          (yield* pending('coordinator', { theme: 'alpha' })).map((m) => m.topic),
          ['issue-84-limit'],
        )
        assert.deepStrictEqual(
          (yield* pending('child', { issue: 84 })).map((m) => m.question),
          ['for 84'],
        )
      }).pipe(Effect.provide(w.layer))
    },
  )
})

describe('the start marker', () => {
  it.effect('records who a branch reports to, reads it back, and a later start replaces it', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* recordStarted({ branch: 'feat/84/x', issue: 84, to: 'orchestrator' })
      yield* recordStarted({ branch: 'feat/84/x', issue: 84, to: 'coordinator', theme: 'alpha' })
      assert.deepStrictEqual(yield* startedBy('feat/84/x'), {
        branch: 'feat/84/x',
        issue: 84,
        to: 'coordinator',
        theme: 'alpha',
      })
      assert.deepStrictEqual(w.names(`${DIR}/started`), ['feat%2F84%2Fx.json'])
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('a branch with no marker, or one that cannot be read, has none', () => {
    const w = world()
    return Effect.gen(function* () {
      assert.strictEqual(yield* startedBy('feat/84/x'), null)
      yield* w.fs.put(`${DIR}/started/feat%2F84%2Fx.json`, '{ cut')
      assert.strictEqual(yield* startedBy('feat/84/x'), null)
      yield* w.fs.put(`${DIR}/started/feat%2F84%2Fx.json`, JSON.stringify({ branch: 'feat/84/x', to: 'boss' }))
      assert.strictEqual(yield* startedBy('feat/84/x'), null)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('a marker is the branch’s own: two branches that flatten alike keep one each', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* recordStarted({ branch: 'feat/84-x', issue: 84, to: 'orchestrator' })
      assert.strictEqual(yield* startedBy('feat-84/x'), null)
      yield* recordStarted({ branch: 'feat-84/x', issue: 84, to: 'coordinator', theme: 'alpha' })
      assert.strictEqual((yield* startedBy('feat/84-x'))?.to, 'orchestrator')
      assert.strictEqual((yield* startedBy('feat-84/x'))?.to, 'coordinator')
      assert.strictEqual(w.names(`${DIR}/started`).length, 2)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('a marker that does not say who, exactly, is none', () => {
    const w = world()
    return Effect.gen(function* () {
      const write = (marker: Record<string, unknown>) =>
        Effect.andThen(
          w.fs.put(`${DIR}/started/feat%2F84%2Fx.json`, JSON.stringify({ branch: 'feat/84/x', ...marker })),
          startedBy('feat/84/x'),
        )
      assert.ok(yield* write({ issue: 84, to: 'coordinator', theme: 'alpha' }), 'the well-formed one is read')
      assert.strictEqual(yield* write({ issue: 84, to: 'coordinator' }), null, 'a coordinator with no theme')
      assert.strictEqual(yield* write({ issue: 84, to: 'coordinator', theme: '../x' }), null, 'a theme not a slug')
      assert.strictEqual(yield* write({ issue: '84', to: 'orchestrator' }), null, 'an issue as a string')
      assert.strictEqual(yield* write({ issue: 1.5, to: 'orchestrator' }), null, 'an issue that is not whole')
      assert.strictEqual(yield* write({ to: 'orchestrator' }), null, 'no issue at all')
    }).pipe(Effect.provide(w.layer))
  })
})
