import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { memoryFileSystem } from '../../testing/file-system.ts'
import { Trigger } from '../ports/trigger.ts'
import { type ActionsRun, pullRequestOfEvent, TriggerActions } from './trigger-actions.ts'

describe('pullRequestOfEvent', () => {
  const event = (fields = {}) => ({
    number: 7,
    title: 't',
    body: null,
    base: { ref: 'main', repo: { full_name: 'o/r' } },
    head: { ref: 'feat/3/x', repo: { full_name: 'o/r' } },
    user: { login: 'octocat' },
    ...fields,
  })

  it('the author and whether the head is a fork', () => {
    assert.strictEqual(pullRequestOfEvent(event()).author, 'octocat')
    assert.strictEqual(pullRequestOfEvent(event()).fromFork, false)
    assert.strictEqual(
      pullRequestOfEvent(event({ head: { ref: 'x', repo: { full_name: 'someone/r' } } })).fromFork,
      true,
    )
    // A deleted fork has no head repository: not this one.
    assert.strictEqual(pullRequestOfEvent(event({ head: { ref: 'x', repo: null } })).fromFork, true)
  })

  it('a deleted account (user null) leaves the author out, an event without repositories the fork out', () => {
    assert.strictEqual(pullRequestOfEvent(event({ user: null })).author, undefined)
    const bare = pullRequestOfEvent(event({ base: { ref: 'main' }, head: { ref: 'x' } }))
    assert.strictEqual(bare.fromFork, undefined)
  })
})

// The trigger of a run whose event's file holds `text`; none without it.
const trigger = (text: string | null, run: Partial<ActionsRun> = {}) => {
  const fs = memoryFileSystem({ dirs: ['/events'] })
  const layer = TriggerActions({ actions: true, ...(text === null ? {} : { eventPath: '/events/e.json' }), ...run })
  return Effect.gen(function* () {
    if (text !== null) yield* fs.put('/events/e.json', text)
    return yield* Trigger.pipe(Effect.provide(layer.pipe(Layer.provide(fs.layer))))
  })
}

describe('TriggerActions', () => {
  it.effect('a pull request event has its action; any other, the ref it is about or the name of the event', () =>
    Effect.gen(function* () {
      const pull = { number: 7, title: 't', body: null, base: { ref: 'main' }, head: { ref: 'x' }, merged: true }
      const event = yield* (yield* trigger(JSON.stringify({ action: 'closed', pull_request: pull }))).event
      assert.ok(event?.kind === 'pull-request')
      assert.deepStrictEqual([event.action, event.pr.number, event.pr.merged], ['closed', 7, true])
      const push = yield* (yield* trigger('{"ref":"refs/heads/main"}')).event
      assert.deepStrictEqual(push, { kind: 'other', ref: 'refs/heads/main', name: 'refs/heads/main' })
      const manual = yield* (yield* trigger('{}', { eventName: 'workflow_dispatch' })).event
      assert.deepStrictEqual(manual, { kind: 'other', ref: '', name: 'workflow_dispatch' })
      const bare = yield* (yield* trigger('{}')).event
      assert.deepStrictEqual(bare, { kind: 'other', ref: '', name: 'without a pull request' })
      assert.strictEqual(yield* (yield* trigger(null)).event, null)
    }),
  )

  it.effect('an event that holds no object, no JSON, or is not there, is a failure naming the file', () =>
    Effect.gen(function* () {
      for (const text of ['null', '[]', '"x"']) {
        const error = yield* Effect.flip((yield* trigger(text)).event)
        assert.strictEqual(error.message, '/events/e.json holds no event object')
      }
      assert.match((yield* Effect.flip((yield* trigger('{')).event)).message, /^\/events\/e\.json: /)
      const gone = yield* trigger(null, { eventPath: '/events/none.json' })
      assert.match((yield* Effect.flip(gone.event)).message, /none\.json/)
    }),
  )

  it.effect('a pull request event of another shape, its action missing included, is a failure naming the file', () =>
    Effect.gen(function* () {
      const pull = { number: 7, title: 't', body: null, base: { ref: 'main' }, head: { ref: 'x' } }
      for (const event of [
        { action: 'opened', pull_request: 'x' },
        { action: 'opened', pull_request: 7 },
        { action: 'opened', pull_request: { number: 7, title: 't', head: { ref: 'x' } } },
        { action: 'opened', pull_request: { ...pull, number: '7' } },
        { action: 'opened', pull_request: { ...pull, head: {} } },
        { pull_request: pull },
      ]) {
        const error = yield* Effect.flip((yield* trigger(JSON.stringify(event))).event)
        assert.strictEqual(error._tag, 'TriggerUnread')
        assert.match(error.message, /^\/events\/e\.json: a pull request event of another shape \(.+\)$/)
      }
    }),
  )

  it.effect("the previous tip is the push event's text; anything else, or an event not read, is none", () =>
    Effect.gen(function* () {
      const tipOf = (text: string | null) => Effect.flatMap(trigger(text), (t) => t.before)
      assert.strictEqual(yield* tipOf('{"before":"abc"}'), 'abc')
      for (const text of ['{"before":7}', '{}', 'not json', null]) assert.strictEqual(yield* tipOf(text), '')
    }),
  )

  it.effect("the run's commit, branch and workflow file; an empty variable names none", () =>
    Effect.gen(function* () {
      const run = { sha: 's', refName: 'main', workflowRef: 'o/r/.github/workflows/ci.yml@refs/heads/main' }
      const { commit, branch, workflow, annotated } = yield* trigger(null, run)
      assert.deepStrictEqual([commit, branch, workflow, annotated], ['s', 'main', 'ci.yml', true])
      const empty = yield* trigger(null, { sha: '', workflowRef: '', actions: false })
      assert.deepStrictEqual([empty.commit, empty.workflow, empty.annotated], [undefined, undefined, false])
    }),
  )
})
