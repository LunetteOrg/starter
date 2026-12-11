import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { lntt, repo } from './harness.ts'

describe('the agents of a round in Orca', () => {
  test('under Claude Code in Orca: each agent is a subagent of the session, and the agents get no hook variables', () => {
    const hooks = join(repo, '.orca/agent-hooks')
    mkdirSync(hooks, { recursive: true })
    const events = join(repo, '.orca-events')
    writeFileSync(join(hooks, 'claude-hook.sh'), `#!/bin/sh\ncat >> ${events}; echo >> ${events}\n`)
    const envlog = join(repo, '.envlog')
    const r = lntt(['--base', 'main'], {
      ORCA_AGENT_HOOK_PORT: '1',
      ORCA_AGENT_HOOK_TOKEN: 't',
      ORCA_PANE_KEY: 'tab:pane',
      CLAUDE_CODE_SESSION_ID: 'sess',
      FAKE_ENVLOG: envlog,
    })
    assert.equal(r.code, 0, r.err)
    // lntt sends the events through scripts it does not wait for: wait for the last one.
    const until = Date.now() + 5000
    while (
      !/"SubagentStop"[^\n]*code · claude sonnet|code · claude sonnet[^\n]*"SubagentStop"/.test(
        existsSync(events) ? readFileSync(events, 'utf8') : '',
      ) &&
      Date.now() < until
    ) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
    }
    const sent = readFileSync(events, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l))
    const mine = sent.filter((e) => e.agent_type === 'code · claude sonnet')
    assert.equal(mine[0].hook_event_name, 'SubagentStart')
    assert.equal(mine[0].session_id, 'sess')
    assert.equal(mine.at(-1).hook_event_name, 'SubagentStop')
    assert.deepEqual([...new Set(readFileSync(envlog, 'utf8').split('\n').filter(Boolean))], ['clean'])
  })
})
