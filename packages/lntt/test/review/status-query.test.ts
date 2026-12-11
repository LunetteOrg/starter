import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { describe, test } from 'node:test'
import {
  BIN,
  bin,
  blocker,
  commit,
  fullState,
  git,
  lntt,
  put,
  query,
  repo,
  stateFile,
  withMaxRounds,
} from './harness.ts'

describe('status --query', () => {
  test('a path, a slice and the shorthand for several fields; exit as status', () => {
    assert.equal(lntt(['--base', 'main']).code, 0)
    const clean = query('.state.clean')
    assert.deepEqual([clean.code, clean.out], [0, 'true\n'])
    commit(3)
    assert.equal(lntt(['--base', 'main'], blocker).code, 1)
    const path = query('.state.findings[] | select(.id=="f1") | .severity')
    assert.deepEqual([path.code, path.out], [1, 'blocker\n'])
    const slice = query('.state.rounds[1:3][] | {round,usd}')
    assert.deepEqual([slice.code, slice.out], [1, '{"round":2,"usd":0.02}\n'])
  })

  test('a string is raw, and quoted with --json; several outputs take a line each', () => {
    assert.equal(lntt(['--base', 'main']).code, 0)
    assert.equal(query('.branch').out, 'feat/1/x\n')
    assert.equal(query('.branch', '--json').out, '"feat/1/x"\n')
    assert.equal(query('.branch, .state.round').out, 'feat/1/x\n1\n')
    assert.equal(query('.branch, .state.round', '--json').out, '"feat/1/x"\n1\n')
    assert.equal(query('.state.blocking', '--json').out, '["blocker","warning"]\n', 'compact')
    assert.equal(query('empty').out, '', 'no output, no empty line')
  })

  test('an expression that does not compile: exit 2, nothing on stdout, the message on stderr', () => {
    assert.equal(lntt(['--base', 'main']).code, 0)
    const r = query('.state |')
    assert.equal(r.code, 2)
    assert.equal(r.out, '')
    assert.match(r.err, /jq: error: syntax error/)
  })

  test('a failure while running: exit 2, and what jq had printed is dropped', () => {
    assert.equal(lntt(['--base', 'main']).code, 0)
    const r = query('.state.round, error("boom")')
    assert.equal(r.code, 2)
    assert.equal(r.out, '')
    assert.match(r.err, /boom/)
    const halted = query('.state.round, ("stop" | halt_error(7))')
    assert.equal(halted.code, 2, 'whatever exit jq halts with')
    assert.equal(halted.out, '')
    assert.match(halted.err, /stop/)
  })

  test('no state: exit 4, a failure on what is not there says no round, and a bad expression stays a usage error', () => {
    const failing = query('.state.open[]')
    assert.equal(failing.code, 4)
    assert.equal(failing.out, '')
    assert.match(failing.err, /^lntt review: no round on feat\/1\/x yet\njq: error .*Cannot iterate over null/)
    const state = query('.state')
    assert.deepEqual([state.code, state.out], [4, 'null\n'])
    const bad = query('.state |')
    assert.equal(bad.code, 2)
    assert.match(bad.err, /syntax error/)
  })

  test("another branch's state is none here: exit 4, and a failure on it too", () => {
    fullState()
    git('switch', '-qc', 'feat/2/y')
    const r = query('.state')
    assert.deepEqual([r.code, r.out], [4, 'null\n'])
    assert.equal(query('.state.round[]').code, 4)
  })

  test('not clean exits 1, at the limit 3', () => {
    assert.equal(lntt(['--base', 'main'], blocker).code, 1)
    assert.equal(query('.state.clean').code, 1)
    withMaxRounds(1)
    const limit = query('.state.atLimit')
    assert.deepEqual([limit.code, limit.out], [3, 'true\n'])
  })

  test('the wasm giving up is a jq failure: exit 2, whatever the state says', () => {
    assert.equal(lntt(['--base', 'main']).code, 0)
    const r = query('def f: 1+f; f')
    assert.equal(r.code, 2, r.err)
    assert.equal(r.out, '')
    assert.match(r.err, /jq gave up/)
  })

  test('a signal ends a query that does not end', async () => {
    const child = spawn(process.execPath, [BIN, 'review', 'status', '--query=repeat(1)|empty'], {
      cwd: repo,
      env: { HOME: repo, PATH: [bin, dirname(process.execPath), '/usr/bin', '/bin'].join(':') },
      stdio: 'ignore',
    })
    const ended = new Promise<string | null>((resolve) => child.on('exit', (_, signal) => resolve(signal)))
    // The time to reach the query; a slow machine only signals it sooner, which also ends it.
    await new Promise((resolve) => setTimeout(resolve, 2000))
    child.kill('SIGTERM')
    const hung = setTimeout(() => child.kill('SIGKILL'), 8000)
    const signal = await ended
    clearTimeout(hung)
    assert.equal(signal, 'SIGTERM')
  })

  test('a long document arrives whole through a pipe', () => {
    fullState()
    const saved = JSON.parse(readFileSync(stateFile(), 'utf8'))
    saved.result.findings[0].what = 'x'.repeat(500_000)
    put(stateFile(), JSON.stringify(saved))
    const json = lntt(['status', '--json'])
    assert.equal(JSON.parse(json.out).state.findings[0].what.length, 500_000)
    assert.equal(query('.state.findings[0].what').out.length, 500_001)
  })

  test('a reader that leaves early does not make it fail', () => {
    fullState()
    const saved = JSON.parse(readFileSync(stateFile(), 'utf8'))
    saved.result.findings[0].what = 'x'.repeat(1_000_000)
    put(stateFile(), JSON.stringify(saved))
    const shell = `{ '${process.execPath}' '${BIN}' review status --json; echo "code $?" >&2; } | head -c 1 >/dev/null`
    const r = spawnSync('sh', ['-c', shell], {
      cwd: repo,
      encoding: 'utf8',
      env: { HOME: repo, PATH: [bin, dirname(process.execPath), '/usr/bin', '/bin'].join(':') },
    })
    assert.equal(r.stderr, 'code 3\n')
  })

  test('--clear does not take it, and it needs an expression', () => {
    assert.equal(lntt(['status', '--clear', '--query=.']).code, 2)
    assert.equal(lntt(['status', '--query']).code, 2)
    assert.equal(lntt(['status', '--query=']).code, 2)
  })

  test('an expression starting with a dash is an expression, never a flag of jq', () => {
    assert.equal(lntt(['--base', 'main']).code, 0)
    for (const expression of ['--help', '--version', '-h', '-n', '-e', '--arg', '--']) {
      const r = query(expression)
      assert.equal(r.code, 2, expression)
      assert.equal(r.out, '', expression)
      assert.match(r.err, /jq: error/, expression)
    }
    assert.deepEqual([query('-1').code, query('-1').out], [0, '-1\n'], 'one that is a valid expression runs as one')
  })

  test('what jq itself sends to stderr on a success goes there', () => {
    assert.equal(lntt(['--base', 'main']).code, 0)
    const r = query('.branch | debug')
    assert.equal(r.code, 0)
    assert.equal(r.out, 'feat/1/x\n')
    assert.match(r.err, /DEBUG/)
  })
})
