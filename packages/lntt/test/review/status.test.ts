import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { blocker, CONFIG, fullState, git, lntt, moveTo, put, query, repo, stateFile } from './harness.ts'

// `lntt review status`: the worktree's state read through lntt review, never from the
// files in the git directory; exit 0 clean, 1 to act on, 3 at the limit, 4 no round here.
describe('lntt review status', () => {
  const json = (args: string[] = [], env: Record<string, string> = {}) => {
    const r = lntt(['status', '--json', ...args], env)
    return { code: r.code, out: JSON.parse(r.out), err: r.err }
  }
  const first = (out: string) => out.split('\n').find((line) => line.startsWith('lntt review: ')) as string

  test('an own clean round: exit 0, the outcome line, and the JSON', () => {
    assert.equal(lntt(['--base', 'main']).code, 0)
    const head = git('rev-parse', '--short', 'HEAD')
    const r = lntt(['status'])
    assert.equal(r.code, 0, r.err)
    assert.match(
      first(r.out),
      new RegExp(
        `^lntt review: feat/1/x: round 1 of 4, reviewed ${head}, clean; 0 open, 0 replied, 0 closed, 1\\.5k tokens, \\$0\\.01$`,
      ),
    )
    assert.equal(r.out.split('\n').at(-2), first(r.out), 'nothing to act on: the outcome line ends it')
    const j = json()
    assert.equal(j.code, 0)
    assert.equal(j.out.branch, 'feat/1/x')
    assert.equal(j.out.running, null)
    assert.equal(j.out.state.branch, 'feat/1/x')
    assert.equal(j.out.state.current, true)
    assert.equal(j.out.state.merged, null, 'no origin: whether it is merged cannot be told')
    assert.equal(j.out.state.round, 1)
    assert.equal(j.out.state.maxRounds, 4)
    assert.equal(j.out.state.allowed, 0)
    assert.equal(j.out.state.limit, 4)
    assert.equal(j.out.state.reviewed, head)
    assert.equal(j.out.state.clean, true)
    assert.equal(j.out.state.atLimit, false)
    assert.deepEqual(j.out.state.open, [])
    assert.deepEqual(j.out.state.replied, [])
    assert.deepEqual(j.out.state.closed, [])
    assert.equal(j.out.state.tokens, 1500)
    assert.equal(j.out.state.cost, 0.01)
    assert.match(j.out.state.updated, /^\d{4}-\d\d-\d\dT/)
    for (const key of [
      'branch',
      'current',
      'updated',
      'merged',
      'round',
      'maxRounds',
      'allowed',
      'limit',
      'reviewed',
      'base',
      'head',
      'clean',
      'atLimit',
      'blocking',
      'open',
      'replied',
      'closed',
      'failed',
      'partial',
      'skipped',
      'tokens',
      'cost',
      'findings',
      'refuted',
      'repeated',
      'rounds',
    ])
      assert.ok(key in j.out.state, key)
    assert.deepEqual([j.out.state.findings, j.out.state.refuted, j.out.state.repeated], [[], [], []])
    assert.deepEqual(
      j.out.state.rounds.map((c: { round: number; usd: number }) => [c.round, c.usd]),
      [[1, 0.01]],
    )
  })

  test('a confirmed blocker: exit 1 and its line; kept by a reply it stays open, withdrawn it is closed', () => {
    assert.equal(lntt(['--base', 'main'], blocker).code, 1)
    const r = lntt(['status'])
    assert.equal(r.code, 1, r.err)
    assert.match(first(r.out), /, not clean; 1 open \(1 blocking\), 0 replied, 0 closed/)
    assert.match(r.out, /^ {2}f1 blocker confirmed a\.ts:1 — wrong$/m)

    assert.equal(lntt(['reply', 'f1', 'no'], { FAKE_REPLY: 'kept\\nstill wrong' }).code, 1)
    const kept = json()
    assert.equal(kept.code, 1)
    assert.deepEqual(
      kept.out.state.open.map((f: { id: string }) => f.id),
      ['f1'],
    )
    assert.deepEqual(kept.out.state.replied[0].reply, { answer: 'no', withdrawn: false })

    assert.equal(lntt(['reply', 'f1', 'line 1 is the point'], { FAKE_REPLY: 'withdrawn\\nfair' }).code, 0)
    const withdrawn = json()
    assert.equal(withdrawn.code, 0)
    assert.deepEqual(withdrawn.out.state.open, [])
    assert.deepEqual(
      withdrawn.out.state.replied.map((f: { id: string; verdict: string }) => [f.id, f.verdict]),
      [['f1', 'withdrawn']],
    )
    assert.deepEqual(
      withdrawn.out.state.closed.map((c: { id: string; outcome: string }) => [c.id, c.outcome]),
      [['f1', 'refuted']],
    )
    assert.match(first(lntt(['status']).out), /, clean; 0 open, 1 replied, 1 closed/)
  })

  test('a reviewer that failed: exit 1 and its line', () => {
    assert.equal(lntt(['--base', 'main'], { FAKE_FAIL_REVIEW: '1' }).code, 1)
    const r = lntt(['status'])
    assert.equal(r.code, 1, r.err)
    assert.match(first(r.out), /reviewed nothing, not clean; 0 open, 0 replied, 0 closed, 1 failed/)
    assert.match(r.out, /^ {2}code · claude sonnet failed: claude exited 1: boom$/m)
  })

  test('at the limit: exit 3, said, atLimit true', () => {
    const config = JSON.parse(CONFIG)
    config.delivery.review.maxRounds = 1
    writeFileSync(join(repo, '.agents/config.jsonc'), JSON.stringify(config))
    git('commit', '-qam', 'maxRounds 1')
    assert.equal(lntt(['--base', 'main'], blocker).code, 1)
    const r = lntt(['status'])
    assert.equal(r.code, 3, r.err)
    assert.match(first(r.out), /^lntt review: feat\/1\/x: round 1 of 1, reviewed \w+, not clean, at the limit; 1 open/)
    const j = json()
    assert.equal(j.code, 3)
    assert.equal(j.out.state.atLimit, true)
    assert.equal(j.out.state.limit, 1)

    assert.equal(lntt(['allow', '1']).code, 0)
    const allowed = json()
    assert.equal(allowed.code, 1, 'the rounds allowed lift the limit')
    assert.equal(allowed.out.state.allowed, 1)
    assert.equal(allowed.out.state.limit, 2)
    assert.equal(allowed.out.state.atLimit, false)
    assert.match(first(lntt(['status']).out), /round 1 of 2, reviewed \w+, not clean; 1 open \(1 blocking\)/)
  })

  test('a clean round at the limit is clean: exit 0', () => {
    const config = JSON.parse(CONFIG)
    config.delivery.review.maxRounds = 1
    writeFileSync(join(repo, '.agents/config.jsonc'), JSON.stringify(config))
    git('commit', '-qam', 'maxRounds 1')
    assert.equal(lntt(['--base', 'main']).code, 0)
    const j = json()
    assert.equal(j.code, 0)
    assert.equal(j.out.state.atLimit, false)
    assert.match(first(lntt(['status']).out), /round 1 of 1, reviewed \w+, clean;/)
  })

  test("another branch's state is none here and stays where it is; a detached HEAD has no round", () => {
    assert.equal(lntt(['--base', 'main'], blocker).code, 1)
    git('switch', '-qc', 'feat/2/y')
    const r = lntt(['status'])
    assert.equal(r.code, 4, r.err)
    assert.equal(r.out, 'lntt review: no round on feat/2/y yet\n')
    assert.deepEqual(json().out, { branch: 'feat/2/y', running: null, state: null })
    assert.equal(existsSync(stateFile()), true, "feat/1/x's state is where it was")

    git('switch', '-q', 'feat/1/x')
    assert.equal(lntt(['status']).code, 1, 'found again on its own branch')
    git('switch', '-q', '--detach')
    const detached = lntt(['status'])
    assert.equal(detached.code, 4)
    assert.equal(detached.out, 'lntt review: no round on detached HEAD yet\n')
    assert.deepEqual(json().out, { branch: null, running: null, state: null })
  })

  test('a branch with no commit yet is named, not taken for a detached HEAD', () => {
    git('switch', '-q', '--orphan', 'feat/9/new')
    const r = lntt(['status'])
    assert.equal(r.code, 4)
    assert.match(r.out, /^lntt review: no round on feat\/9\/new yet$/m)
  })

  test('in a linked worktree and in the main checkout, each reads its own state', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'lntt-review-wt-')))
    const wt = join(dir, 'wt')
    const main = repo
    try {
      assert.equal(lntt(['--base', 'main']).code, 0)
      git('worktree', 'add', '-q', '-b', 'feat/3/z', wt, 'main')
      moveTo({ repo: wt })
      writeFileSync(join(wt, 'a.ts'), 'export const a = 3\n')
      git('commit', '-qam', 'another change')
      assert.equal(lntt(['--base', 'main'], blocker).code, 1)
      const linked = lntt(['status'])
      assert.equal(linked.code, 1, linked.err)
      assert.match(first(linked.out), /^lntt review: feat\/3\/z: round 1 of 4/)
      moveTo({ repo: main })
      const own = lntt(['status'])
      assert.equal(own.code, 0, own.err)
      assert.match(first(own.out), /^lntt review: feat\/1\/x: round 1 of 4, reviewed \w+, clean/)
      assert.doesNotMatch(own.out, /^ {2}f1 |feat\/3\/z/m, 'a line of f1: the reviewed sha may hold those letters')
    } finally {
      moveTo({ repo: main })
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('--clear on the current branch once it is merged into the base', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'lntt-review-origin-')))
    try {
      assert.equal(lntt(['--base', 'main']).code, 0)
      execFileSync('git', ['init', '-q', '--bare', '-b', 'main', join(dir, 'origin.git')])
      git('remote', 'add', 'origin', join(dir, 'origin.git'))
      git('push', '-q', 'origin', 'main:main')
      git('fetch', '-q', 'origin')
      assert.equal(json().out.state.merged, false)
      const refused = lntt(['status', '--clear'])
      assert.equal(refused.code, 1)
      assert.match(refused.err, /the current branch, and it is not merged \(not in origin\/main\): nothing cleared$/m)

      git('push', '-q', 'origin', 'feat/1/x:main')
      git('fetch', '-q', 'origin')
      assert.equal(json().out.state.merged, true)
      // A candidate GitHub cannot name (no gh here): the base may be the wrong one, so
      // whether the branch is merged cannot be told, and --clear says why.
      const config = JSON.parse(CONFIG)
      config.delivery.candidate = { prefix: 'candidate/' }
      writeFileSync(join(repo, '.agents/config.jsonc'), JSON.stringify(config))
      assert.equal(json().out.state.merged, null)
      const unknown = lntt(['status', '--clear'])
      assert.equal(unknown.code, 1)
      assert.match(unknown.err, /whether it is merged cannot be told \(the open candidate is unknown/)
      git('checkout', '-q', '--', '.agents/config.jsonc')
      const r = lntt(['status', '--clear'])
      assert.equal(r.code, 0, r.err)
      assert.equal(r.out, "lntt review: cleared feat/1/x's state, ledger and progress\n")
      assert.equal(existsSync(stateFile()), false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('--clear with --json, and an unknown flag: usage, exit 2', () => {
    assert.equal(lntt(['status', '--clear', '--json']).code, 2)
    assert.equal(lntt(['status', '--nope']).code, 2)
  })
})

describe('status, folded', () => {
  const THINGS = [
    'lntt review: feat/1/x: round 4 of 4, reviewed abc, not clean, at the limit; 2 open (1 blocking), 1 replied, 5 closed, 1 failed, 1 partial, 2k tokens, $1.50',
    '  f2 blocker confirmed a.ts:1 — f2 what',
    '  f1 note unverified a.ts:1 — f1 what',
    '  code · claude x failed: boom',
    '  tests · claude y: 2 lines not read',
    '  f6 warning repeats f0 a.ts:1 — f6 what',
  ]

  test('each level as its count, a zero shown, then the outcome and what to act on', () => {
    fullState()
    const r = lntt(['status'])
    assert.equal(r.code, 3, r.err)
    assert.equal(
      r.out,
      `${[
        'findings: 3',
        'open: 2',
        'refuted: 2',
        'repeated: 1',
        'closed: 5',
        'failed: 1',
        'partial: 1',
        'skipped: 0',
        'rounds: 4',
        ...THINGS,
      ].join('\n')}\n`,
    )
  })

  test('a failed agent takes one short line, its whole error left in the state', () => {
    fullState()
    const saved = JSON.parse(readFileSync(stateFile(), 'utf8'))
    saved.result.failed = [
      { lens: 'code', agent: 'a', error: 'first\nsecond' },
      { lens: 'code', agent: 'b', error: 'x'.repeat(40_000) },
    ]
    put(stateFile(), JSON.stringify(saved))
    const lines = lntt(['status']).out.split('\n')
    assert.ok(lines.includes('  code · a failed: first …'), lines.join('\n'))
    assert.ok(lines.includes(`  code · b failed: ${'x'.repeat(200)}…`), 'capped')
    assert.equal(lines.includes('second'), false)
    assert.equal(query('.state.failed[0].error').out, 'first\nsecond\n')
  })

  test('a skipped agent is counted on the outcome line', () => {
    fullState()
    const saved = JSON.parse(readFileSync(stateFile(), 'utf8'))
    saved.result.skipped = [{ lens: 'code', agent: 'a', error: 'e' }]
    put(stateFile(), JSON.stringify(saved))
    assert.match(lntt(['status']).out, /, 1 partial, 1 skipped, /)
  })

  test('--json carries the last round whole, and the rounds', () => {
    fullState()
    const { state } = JSON.parse(lntt(['status', '--json']).out)
    const ids = (list: { id: string }[]) => list.map((f) => f.id)
    assert.deepEqual(ids(state.findings), ['f1', 'f2', 'f3'])
    assert.deepEqual(ids(state.open), ['f1', 'f2'])
    assert.deepEqual(ids(state.refuted), ['f4', 'f5'])
    assert.deepEqual(ids(state.closed), ['a', 'b', 'c', 'd', 'e'])
    assert.deepEqual(state.repeated[0].closedBy, 'f0')
    assert.deepEqual(state.repeated[0].closedWhat, 'the old text')
    assert.deepEqual([state.scope, state.lenses], ['first round', ['code']])
    assert.deepEqual(
      state.rounds.map((c: { round: number }) => c.round),
      [1, 2, 3, 4],
    )
  })
})
