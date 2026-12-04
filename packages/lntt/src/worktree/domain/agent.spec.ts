import { assert, describe, it } from '@effect/vitest'
import { agentArgs, shellLaunch, toolFailure, worktreeHost } from './agent.ts'

describe('the host that creates the worktree', () => {
  it('Orca, Herdr, or plain git', () => {
    assert.strictEqual(worktreeHost({ TERM_PROGRAM: 'Orca', ORCA_WORKTREE_ID: 'x' }), 'orca')
    assert.strictEqual(worktreeHost({ HERDR_ENV: '1' }), 'herdr')
    assert.strictEqual(worktreeHost({}), 'git')
  })

  it('hosts that cannot create worktrees fall back to git', () => {
    assert.strictEqual(worktreeHost({ TERM_PROGRAM: 'waveterm' }), 'git')
    assert.strictEqual(worktreeHost({ CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' }), 'git')
  })

  it('nested: Herdr running in an Orca terminal is the innermost, so Herdr creates it', () => {
    assert.strictEqual(worktreeHost({ TERM_PROGRAM: 'Orca', ORCA_WORKTREE_ID: 'x', HERDR_ENV: '1' }), 'herdr')
  })
})

describe('the agent arguments', () => {
  it('model and effort, as each agent spells them', () => {
    assert.deepStrictEqual(agentArgs({ kind: 'claude', model: 'sonnet', effort: 'high' }), [
      '--model',
      'sonnet',
      '--effort',
      'high',
    ])
    assert.deepStrictEqual(agentArgs({ kind: 'codex', model: 'gpt-6', effort: 'xhigh' }), [
      '--model',
      'gpt-6',
      '-c',
      'model_reasoning_effort="xhigh"',
    ])
    assert.deepStrictEqual(agentArgs({ kind: 'claude' }), [])
  })

  it('what the agent cannot take is an error, not a silent drop', () => {
    assert.throws(() => agentArgs({ kind: 'opencode', effort: 'high' }), /opencode/)
    assert.throws(() => agentArgs({ kind: 'pi', effort: 'high' }), /pi/)
  })

  it('opencode takes its model through its inline configuration, on a standalone server', () => {
    assert.strictEqual(
      shellLaunch({ kind: 'opencode', model: 'opencode/deepseek-v4.1-flash-free' }),
      `OPENCODE_CONFIG_CONTENT='{"model":"opencode/deepseek-v4.1-flash-free"}' opencode --standalone`,
    )
    assert.strictEqual(shellLaunch({ kind: 'opencode' }), null)
    assert.strictEqual(shellLaunch({ kind: 'claude', model: 'sonnet' }), null)
    assert.throws(() => shellLaunch({ kind: 'opencode', model: "x'; rm -rf ~" }), /provider\/model/)
  })
})

describe('a tool that refuses', () => {
  it('the reason Orca writes in its JSON reply, not "Command failed"', () => {
    const stdout = JSON.stringify({
      ok: false,
      error: { code: 'invalid_argument', message: 'Agent claude model haiku does not support effort low.' },
    })
    assert.strictEqual(
      toolFailure('orca', ['worktree', 'create', '--name', 'x'], stdout, ''),
      'orca worktree create: Agent claude model haiku does not support effort low.',
    )
  })

  it('JSON with no message falls back to what was printed', () => {
    assert.strictEqual(
      toolFailure('orca', ['a', 'b'], '{"ok":false}', 'stderr says why'),
      'orca a b: {"ok":false} stderr says why',
    )
    assert.strictEqual(toolFailure('orca', ['a', 'b'], 'null', ''), 'orca a b: null')
  })

  it('otherwise the last lines of what it printed', () => {
    assert.strictEqual(toolFailure('git', ['x', 'y'], '', '1\n2\n3\n4\n5'), 'git x y: 3 4 5')
    assert.strictEqual(
      toolFailure('herdr', ['pane', 'run'], '', 'boom\nno such pane\n'),
      'herdr pane run: boom no such pane',
    )
    assert.strictEqual(toolFailure('git', ['worktree', 'add'], '', ''), 'git worktree add failed')
  })
})
