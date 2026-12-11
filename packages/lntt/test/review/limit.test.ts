import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { blocker, commit, git, lntt, log, put, repo, state, stateFile, withMaxRounds } from './harness.ts'

describe('delivery.review.warningRounds', () => {
  test('a warningRounds below 1 does not validate', () => {
    writeFileSync(join(repo, '.agents/config.jsonc'), '{"delivery":{"review":{"warningRounds":0}}}')
    git('commit', '-qam', 'bad')
    const r = lntt(['--base', 'main'])
    assert.equal(r.code, 1)
    assert.match(r.err, /warningRounds must be >= 1/)
  })
})

describe('lntt review at delivery.review.maxRounds', () => {
  const progress = () => readFileSync(join(repo, '.git/lntt-review.progress'), 'utf8')
  const events = () =>
    progress()
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l))
  const open = { FAKE_REVIEW: '- [warning] a.ts:1 — w — a', FAKE_VERIFY: 'confirmed\\np' }

  // The start marker lntt worktree start leaves in the mailbox for the branch.
  const startedBy = (marker: Record<string, unknown>) => {
    mkdirSync(join(repo, '.git/lntt-messages/started'), { recursive: true })
    writeFileSync(join(repo, '.git/lntt-messages/started/feat%2F1%2Fx.json'), JSON.stringify(marker))
  }
  // The messages of a directory, without their answers.
  const messages = (dir: string) =>
    readdirSync(join(repo, '.git/lntt-messages', dir)).filter(
      (name) => name.endsWith('.md') && !name.endsWith('.answer.md'),
    )

  test('a child of a theme sends what is open to its coordinator, and says how to wait for the answer', () => {
    withMaxRounds(1)
    assert.equal(lntt(['--base', 'main'], open).code, 1)
    commit(3)
    startedBy({ branch: 'feat/1/x', issue: 1, to: 'coordinator', theme: 'alpha' })

    const r = lntt(['--base', 'main'], open)
    assert.equal(r.code, 3, r.err)
    const [file, ...more] = messages('to-coordinator-alpha')
    assert.equal(more.length, 0)
    const id = (file as string).replace(/\.md$/, '')
    assert.match(id, /^\d{8}-\d{6}-issue-1-review-limit$/)
    const text = readFileSync(join(repo, '.git/lntt-messages/to-coordinator-alpha', file as string), 'utf8')
    assert.match(
      text,
      /^#1 feat\/1\/x: lntt review limit, round 2 would pass delivery\.review\.maxRounds \(1\); still open: f1 \(warning, confirmed\); decide: pnpm exec lntt review allow <rounds>, or how each open finding ends \(an issue that follows it up, or the reason to drop it\)$/m,
    )
    assert.match(text, /^- f1 \[warning, confirmed\] a\.ts:1 — w — a$/m)
    assert.deepEqual(events().at(-1).asked, {
      id,
      to: 'coordinator',
      path: join(repo, '.git/lntt-messages/to-coordinator-alpha', file as string),
    })
    assert.match(
      r.err,
      new RegExp(
        `^lntt review: limit: sent ${id} to the coordinator alpha; wait with: pnpm exec lntt ask --wait ${id}$`,
        'm',
      ),
    )
  })

  test('a plain child sends what is open to the orchestrator, the topic tagged with its issue', () => {
    withMaxRounds(1)
    lntt(['--base', 'main'], open)
    commit(3)
    startedBy({ branch: 'feat/1/x', issue: 1, to: 'orchestrator' })

    const r = lntt(['--base', 'main'], open)
    assert.equal(r.code, 3, r.err)
    const [file, ...more] = messages('to-orchestrator')
    assert.equal(more.length, 0)
    assert.match(file as string, /^\d{8}-\d{6}-issue-1-review-limit\.md$/)
    assert.equal(events().at(-1).asked.id, (file as string).replace(/\.md$/, ''))
    assert.match(r.err, /limit: sent \S+ to the orchestrator; wait with: pnpm exec lntt ask --wait /)
  })

  test('a limit already sent and not answered is not sent again; once answered, the next limit is', () => {
    withMaxRounds(1)
    lntt(['--base', 'main'], open)
    commit(3)
    startedBy({ branch: 'feat/1/x', issue: 1, to: 'coordinator', theme: 'alpha' })

    const first = lntt(['--base', 'main'], open)
    assert.equal(first.code, 3, first.err)
    const id = events().at(-1).asked.id
    const again = lntt(['--base', 'main'], open)
    assert.equal(again.code, 3, again.err)
    assert.deepEqual(messages('to-coordinator-alpha'), [`${id}.md`])
    assert.equal(events().at(-1).asked.id, id)
    assert.match(
      again.err,
      new RegExp(
        `^lntt review: limit: already sent ${id} to the coordinator alpha; wait with: pnpm exec lntt ask --wait ${id}$`,
        'm',
      ),
    )

    writeFileSync(join(repo, '.git/lntt-messages/to-coordinator-alpha', `${id}.answer.md`), 'Open an issue.\n')
    const after = lntt(['--base', 'main'], open)
    assert.equal(after.code, 3, after.err)
    assert.equal(messages('to-coordinator-alpha').length, 2)
    assert.notEqual(events().at(-1).asked.id, id)
    assert.match(after.err, /limit: sent /)
  })

  test('a limit sent under a topic with a collision suffix is still the one waited on', () => {
    withMaxRounds(1)
    lntt(['--base', 'main'], open)
    commit(3)
    startedBy({ branch: 'feat/1/x', issue: 1, to: 'coordinator', theme: 'alpha' })
    const id = '20260101-000000-issue-1-review-limit-2'
    mkdirSync(join(repo, '.git/lntt-messages/to-coordinator-alpha'), { recursive: true })
    writeFileSync(join(repo, '.git/lntt-messages/to-coordinator-alpha', `${id}.md`), '#1 feat/1/x: lntt review limit\n')
    const r = lntt(['--base', 'main'], open)
    assert.equal(r.code, 3, r.err)
    assert.deepEqual(messages('to-coordinator-alpha'), [`${id}.md`])
    assert.equal(events().at(-1).asked.id, id)
  })

  test('another branch’s pending limit does not stand for this one', () => {
    withMaxRounds(1)
    lntt(['--base', 'main'], open)
    commit(3)
    startedBy({ branch: 'feat/1/x', issue: 1, to: 'coordinator', theme: 'alpha' })
    mkdirSync(join(repo, '.git/lntt-messages/to-coordinator-alpha'), { recursive: true })
    writeFileSync(
      join(repo, '.git/lntt-messages/to-coordinator-alpha/20260101-000000-issue-2-review-limit.md'),
      '#2 feat/2/y: lntt review limit\n',
    )
    const r = lntt(['--base', 'main'], open)
    assert.equal(r.code, 3, r.err)
    assert.equal(messages('to-coordinator-alpha').length, 2)
    assert.match(r.err, /limit: sent /)
  })

  test('a coordinator’s own branch sends its limit to the orchestrator, on no issue', () => {
    withMaxRounds(1)
    lntt(['--base', 'main'], open)
    commit(3)
    startedBy({ branch: 'feat/1/x', issue: null, to: 'orchestrator', theme: 'alpha' })

    const r = lntt(['--base', 'main'], open)
    assert.equal(r.code, 3, r.err)
    const [file, ...more] = messages('to-orchestrator')
    assert.equal(more.length, 0)
    assert.match(file as string, /^\d{8}-\d{6}-review-limit\.md$/)
    const text = readFileSync(join(repo, '.git/lntt-messages/to-orchestrator', file as string), 'utf8')
    assert.match(text, /^feat\/1\/x: lntt review limit, /)
    assert.ok(!existsSync(join(repo, '.git/lntt-messages/to-coordinator-alpha')))
  })

  test('a branch still on the name Orca gave it finds the marker of its conventional name', () => {
    git('branch', '-m', 'ilmeskio/feat-1-x')
    withMaxRounds(1)
    lntt(['--base', 'main'], open)
    commit(3)
    startedBy({ branch: 'feat/1/x', issue: 1, to: 'orchestrator' })

    const r = lntt(['--base', 'main'], open)
    assert.equal(r.code, 3, r.err)
    const [file] = messages('to-orchestrator')
    assert.match(file as string, /^\d{8}-\d{6}-issue-1-review-limit\.md$/)
    const text = readFileSync(join(repo, '.git/lntt-messages/to-orchestrator', file as string), 'utf8')
    assert.match(text, /^#1 ilmeskio\/feat-1-x: lntt review limit, /)
  })

  test('a message that cannot be sent is a warning; the round still stops with exit 3', () => {
    withMaxRounds(1)
    lntt(['--base', 'main'], open)
    commit(3)
    startedBy({ branch: 'feat/1/x', issue: 1, to: 'orchestrator' })
    // A file where the directory of the message would go.
    writeFileSync(join(repo, '.git/lntt-messages/to-orchestrator'), '')

    const r = lntt(['--base', 'main'], open)
    assert.equal(r.code, 3, r.err)
    assert.match(r.err, /^lntt review: limit: could not send to the orchestrator: /m)
    assert.equal(events().at(-1).asked, undefined)
  })

  test('what is open at the limit: a withdrawn finding is not, a failed reviewer is', () => {
    withMaxRounds(1)
    lntt(['--base', 'main'], open)
    lntt(['reply', 'f1', 'no'], { FAKE_REPLY: 'withdrawn\\nfair' })
    commit(3)
    const r = lntt(['--base', 'main'])
    assert.equal(r.code, 3, r.err)
    assert.match(r.err, /still open: nothing$/m)
    assert.doesNotMatch(r.out, /^ {2}f1 /m)
    assert.equal(events().at(-1).open, 0)

    git('switch', '-qc', 'feat/2/y')
    commit(4)
    assert.equal(lntt(['--base', 'main'], { FAKE_FAIL_REVIEW: '1' }).code, 1)
    commit(5)
    const calls = readFileSync(log, 'utf8')
    const failed = lntt(['--base', 'main'])
    assert.equal(failed.code, 3, failed.err)
    assert.match(failed.err, /still open: code · claude sonnet failed$/m)
    assert.match(failed.out, /^ {2}code · claude sonnet failed: claude exited 1: boom$/m)
    assert.equal(events().at(-1).failed, 1)
    assert.equal(readFileSync(log, 'utf8'), calls, 'no agent started')
  })

  test('allow is refused before any round on the branch, and with a count that is not a whole number from 1', () => {
    assert.match(lntt(['allow', '1']).err, /no round on feat\/1\/x yet/)
    assert.equal(existsSync(join(repo, '.git/lntt-review.progress')), false, 'a refused allow starts no progress')
    assert.equal(existsSync(join(repo, '.git/lntt-review.lock')), false, 'the lock goes with the refusal')
    lntt(['--base', 'main'])
    const before = readFileSync(stateFile(), 'utf8')
    for (const count of [['0'], [], ['abc'], ['1.5'], ['-1'], ['1', '2']]) {
      assert.equal(lntt(['allow', ...count]).code, 2, `allow ${count.join(' ')}`)
    }
    assert.equal(readFileSync(stateFile(), 'utf8'), before)
  })

  test('a maxRounds below 1 does not validate', () => {
    withMaxRounds(0)
    const r = lntt(['--base', 'main'])
    assert.equal(r.code, 1)
    assert.match(r.err, /maxRounds must be >= 1/)
  })
})

describe("the limit's stdout", () => {
  test('is the summary, with exit 3; what was asked and the total are on stderr', () => {
    withMaxRounds(1)
    assert.equal(lntt(['--base', 'main'], blocker).code, 1)
    commit(3)
    const r = lntt(['--base', 'main'], blocker)
    assert.equal(r.code, 3, r.err)
    assert.match(
      r.out,
      /^lntt review: feat\/1\/x: round 1 of 1, reviewed \w+, not clean, at the limit, round 2 refused at the limit; 1 open \(1 blocking\), 0 replied, 0 closed, 3k tokens, \$0\.02\n {2}f1 blocker confirmed a\.ts:1 — wrong\n$/,
    )
    assert.equal(
      r.out.replace(', round 2 refused at the limit', ''),
      lntt(['status']).out.split('\n').slice(9).join('\n'),
    )
    assert.match(r.err, /lntt review: branch total: 1 round, 3k tokens, 0\.02 USD/)
  })

  test('a state written before a field existed is summed up too', () => {
    withMaxRounds(1)
    assert.equal(lntt(['--base', 'main'], blocker).code, 1)
    const old = state()
    delete old.result.blocking
    delete old.result.failed
    delete old.result.partial
    delete old.result.closed
    put(stateFile(), JSON.stringify(old))
    commit(3)
    const r = lntt(['--base', 'main'], blocker)
    assert.equal(r.code, 3, r.err)
    assert.match(r.out, /^ {2}f1 blocker confirmed a\.ts:1 — wrong$/m)
  })
})
