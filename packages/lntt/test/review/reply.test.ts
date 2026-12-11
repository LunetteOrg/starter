import assert from 'node:assert/strict'
import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { bin, blocker, lntt, log, stateFile } from './harness.ts'

describe('lntt review reply', () => {
  test('a reply that says how a finding ended takes no words beside its flag; what is neither is a usage error', () => {
    const note = { FAKE_REVIEW: '- [note] a.ts:1 — n — a\\n- [note] (no anchor) — m — a' }
    assert.equal(lntt(['--base', 'main'], note).code, 1)
    const before = readFileSync(stateFile(), 'utf8')
    for (const args of [
      ['--fixed', 'now'],
      ['--issue'],
      ['--issue', '0'],
      ['--issue', 'x'],
      ['--issue', '1', '2'],
      ['--decided'],
      ['--decided', ' '],
      ['--decided', 'out', 'of', 'scope'],
      ['no', '--decided', 'x'],
      ['no', '--issue', 'covers', 'it'],
      [],
      [''],
    ]) {
      assert.equal(lntt(['reply', 'f1', ...args]).code, 2, args.join(' '))
    }
    for (const flag of ['--json', '--query=.', '--clear', '--prune', '--dry-run']) {
      assert.equal(lntt(['status', '--body', flag]).code, 2, flag)
    }
    assert.equal(readFileSync(stateFile(), 'utf8'), before)

    for (const args of [
      ['f1', '--fixed'],
      ['--fixed', 'f1'],
    ]) {
      const early = lntt(['reply', ...args])
      assert.equal(early.code, 1)
      assert.match(early.err, /error: f1: no commit since the round that found it/)
    }
    const dropped = lntt(['reply', 'f1', '--', 'no', '--issue', 'covers', 'it'])
    assert.deepEqual(JSON.parse(dropped.out), { id: 'f1', outcome: 'dropped', reason: 'no --issue covers it' })
    const decided = lntt(['reply', 'f2', '--decided', 'out of scope'])
    assert.deepEqual(JSON.parse(decided.out), {
      id: 'f2',
      outcome: 'dropped',
      reason: 'out of scope',
      decided: true,
    })
    const body = lntt(['status', '--body'])
    assert.equal(body.code, 0, body.err)
    assert.equal(
      body.out,
      [
        '- f1 [note] (no anchor) — m — dropped: no --issue covers it',
        '- f2 [note] `a.ts:1` — n — dropped: out of scope (decided by a person)',
        '',
      ].join('\n'),
    )
  })

  test('--issue takes the number with or without its mark, and asks gh for it', () => {
    const note = { FAKE_REVIEW: '- [note] a.ts:1 — n — a' }
    assert.equal(lntt(['--base', 'main'], note).code, 1)
    writeFileSync(
      join(bin, 'gh'),
      `#!/bin/sh\necho "$*" >> "${log}"\nprintf 't\\thttps://github.com/o/r/issues/12\\n'\n`,
    )
    chmodSync(join(bin, 'gh'), 0o755)
    const r = lntt(['reply', 'f1', '--issue', '#12'])
    assert.deepEqual(JSON.parse(r.out), { id: 'f1', outcome: 'followed-up', issue: 12 }, r.err)
    assert.match(readFileSync(log, 'utf8'), /^api repos\/\{owner\}\/\{repo\}\/issues\/12 /m)
  })

  test('a reply answers in JSON, as it did', () => {
    assert.equal(lntt(['--base', 'main'], blocker).code, 1)
    const reply = lntt(['reply', 'f1', 'no'], { FAKE_REPLY: 'kept\\nstill wrong' })
    assert.equal(JSON.parse(reply.out).id, 'f1')
  })
})
