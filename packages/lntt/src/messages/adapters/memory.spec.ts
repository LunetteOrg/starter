import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as TestClock from 'effect/testing/TestClock'
import { Mailbox, MailboxFailed } from '../ports/mailbox.ts'
import { MailboxMemory, mailboxState } from './memory.ts'

const ROOT = '/repo/.git/lntt-messages'
const AT = new Date('2026-10-17T10:15:00').getTime()

describe('MailboxMemory', () => {
  it.effect('places a question by the rules of the files: its role, its issue in the topic, a second one apart', () => {
    const state = mailboxState()
    return Effect.gen(function* () {
      yield* TestClock.setTime(AT)
      const mailbox = yield* Mailbox
      const first = yield* mailbox.send('orchestrator', 'Ready to push?', { issue: 7 })
      assert.deepStrictEqual(first, {
        id: '20261017-101500-issue-7-ready-push',
        topic: 'issue-7-ready-push',
        to: 'orchestrator',
        path: `${ROOT}/to-orchestrator/20261017-101500-issue-7-ready-push.md`,
        question: 'Ready to push?',
      })
      const second = yield* mailbox.send('orchestrator', 'Ready to push?', { issue: 7 })
      assert.strictEqual(second.id, '20261017-101500-issue-7-ready-push-2')
      assert.deepStrictEqual((yield* mailbox.sent(first.id)).path, first.path)
      assert.deepStrictEqual(
        (yield* mailbox.messages('orchestrator')).map((m) => m.id),
        [first.id, second.id],
      )
      assert.deepStrictEqual(yield* mailbox.messages('child', { issue: 7 }), [])
    }).pipe(Effect.provide(MailboxMemory(ROOT, state)))
  })

  it.effect('the first answer stays; an empty one, or one to no message, fails', () => {
    const state = mailboxState()
    return Effect.gen(function* () {
      const mailbox = yield* Mailbox
      const message = yield* mailbox.send('child', 'Go on', { issue: 7 })
      assert.strictEqual(yield* mailbox.answerTo(message), null)
      assert.strictEqual(yield* mailbox.answer(message.id, ' yes '), message.path.replace(/\.md$/, '.answer.md'))
      assert.strictEqual(yield* mailbox.answerTo(message), 'yes\n')
      assert.deepStrictEqual(yield* mailbox.pending('child', { issue: 7 }), [])
      assert.strictEqual(
        (yield* Effect.flip(mailbox.answer(message.id, 'no'))).message,
        `${message.id} is already answered`,
      )
      assert.strictEqual((yield* Effect.flip(mailbox.answer(message.id, ' '))).message, 'the answer is empty')
      assert.strictEqual(
        (yield* Effect.flip(mailbox.answer('20261017-101500-nope', 'x'))).message,
        `no message 20261017-101500-nope in ${ROOT}`,
      )
    }).pipe(Effect.provide(MailboxMemory(ROOT, state)))
  })

  it.effect('an id is a message’s name, with or without .md; one named in two roles is ambiguous', () => {
    const state = mailboxState()
    return Effect.gen(function* () {
      yield* TestClock.setTime(AT)
      const mailbox = yield* Mailbox
      const message = yield* mailbox.send('orchestrator', 'Ready?', { topic: 'ready' })
      assert.deepStrictEqual(yield* mailbox.sent(`${message.id}.md`), message)
      assert.strictEqual(
        (yield* Effect.flip(mailbox.sent(`../${message.id}`))).message,
        `no message ../${message.id} in ${ROOT}`,
      )
      yield* mailbox.send('child', 'Ready?', { topic: 'ready', issue: 7 })
      assert.match((yield* Effect.flip(mailbox.answer(message.id, 'yes'))).message, /names more than one message: /)
    }).pipe(Effect.provide(MailboxMemory(ROOT, state)))
  })

  it.effect('a marker recorded replaces the earlier one, with when it was written; forgotten, it is gone', () => {
    const state = mailboxState()
    return Effect.gen(function* () {
      yield* TestClock.setTime(AT)
      const mailbox = yield* Mailbox
      yield* mailbox.recordStarted({ branch: 'feat/7/x', issue: 7, to: 'orchestrator' })
      yield* mailbox.recordStarted({ branch: 'feat/7/x', issue: 7, to: 'orchestrator', worktree: '/w/x' })
      assert.deepStrictEqual(yield* mailbox.markers, [
        { branch: 'feat/7/x', marker: { branch: 'feat/7/x', issue: 7, to: 'orchestrator', worktree: '/w/x' }, at: AT },
      ])
      yield* mailbox.forgetStarted('feat/7/x')
      assert.strictEqual(yield* mailbox.startedBy('feat/7/x'), null)
    }).pipe(Effect.provide(MailboxMemory(ROOT, state)))
  })

  it.effect('a mailbox that cannot be found fails every call with why', () =>
    Effect.gen(function* () {
      const mailbox = yield* Mailbox
      assert.strictEqual((yield* Effect.flip(mailbox.markers)).message, 'no git here')
      assert.strictEqual((yield* Effect.flip(mailbox.send('child', 'x', { issue: 1 }))).message, 'no git here')
    }).pipe(Effect.provide(MailboxMemory(new MailboxFailed({ message: 'no git here' })))),
  )
})
