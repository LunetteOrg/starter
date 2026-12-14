import { assert, describe, it } from '@effect/vitest'
import { detectSessionHost } from './session-host.ts'

describe('detecting where the session runs', () => {
  it('Orca, Wave, Herdr, Claude desktop, or a plain terminal', () => {
    assert.strictEqual(detectSessionHost({ TERM_PROGRAM: 'Orca', ORCA_WORKTREE_ID: 'x' }), 'orca')
    assert.strictEqual(detectSessionHost({ TERM_PROGRAM: 'waveterm' }), 'wave')
    assert.strictEqual(detectSessionHost({ WAVETERM_BLOCKID: 'b' }), 'wave')
    assert.strictEqual(detectSessionHost({ HERDR_ENV: '1' }), 'herdr')
    assert.strictEqual(detectSessionHost({ CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' }), 'claude-desktop')
    assert.strictEqual(detectSessionHost({ TERM_PROGRAM: 'Apple_Terminal' }), 'terminal')
  })

  it('Herdr inside Orca or Wave is Herdr: its panes inherit the variables of the terminal that started it', () => {
    // As observed in a pane of herdr 0.9.3 whose server was started with ORCA_* and WAVETERM_* set.
    const pane = { TERM_PROGRAM: 'herdr', HERDR_ENV: '1', ORCA_WORKTREE_ID: 'x', WAVETERM_BLOCKID: 'b' }
    assert.strictEqual(detectSessionHost(pane), 'herdr')
    assert.strictEqual(detectSessionHost({ TERM_PROGRAM: 'Orca', ORCA_WORKTREE_ID: 'x', HERDR_ENV: '1' }), 'herdr')
  })

  it('Claude desktop by the entrypoints Claude Code itself counts as desktop', () => {
    for (const entrypoint of ['claude-desktop', 'claude-desktop-3p', 'local-agent'])
      assert.strictEqual(detectSessionHost({ CLAUDE_CODE_ENTRYPOINT: entrypoint }), 'claude-desktop', entrypoint)
    for (const entrypoint of ['cli', 'claude-vscode', 'sdk-ts'])
      assert.strictEqual(detectSessionHost({ CLAUDE_CODE_ENTRYPOINT: entrypoint }), 'terminal', entrypoint)
    // The app sets it on the claude it starts, whatever the variables it inherited.
    assert.strictEqual(
      detectSessionHost({ CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', HERDR_ENV: '1' }),
      'claude-desktop',
    )
  })
})
