import { assert, describe, it } from '@effect/vitest'
import * as Result from 'effect/Result'
import type { Agent } from '../../worktree/domain/agent.ts'
import * as cli from './agent-cli.ts'

// What the module gives, or the AgentFailed it refused with, thrown.
const headlessInvocation = (agent: Agent, prompt: string, session?: string) =>
  Result.getOrThrow(cli.headlessInvocation(agent, prompt, session))
const parseReply = (kind: string, stdout: string) => Result.getOrThrow(cli.parseReply(kind, stdout))

describe('a headless agent, read-only', () => {
  it('claude: print mode, JSON, only the read tools and no MCP server, the prompt on stdin', () => {
    const inv = headlessInvocation({ kind: 'claude', model: 'sonnet', effort: 'medium' }, 'PROMPT')
    assert.strictEqual(inv.command, 'claude')
    assert.deepStrictEqual(inv.args, [
      '-p',
      '--output-format',
      'json',
      '--tools',
      'Read,Grep,Glob',
      '--strict-mcp-config',
      '--mcp-config',
      '{"mcpServers":{}}',
      '--model',
      'sonnet',
      '--effort',
      'medium',
    ])
    assert.strictEqual(inv.stdin, 'PROMPT')
    assert.deepStrictEqual(inv.env, {})
  })

  it('claude: a session to resume', () => {
    const inv = headlessInvocation({ kind: 'claude' }, 'P', 'abc')
    assert.deepStrictEqual(inv.args.slice(-2), ['--resume', 'abc'])
  })

  it('opencode: run on a standalone server, an inline agent allowed only to read, the prompt on stdin', () => {
    const inv = headlessInvocation({ kind: 'opencode', model: 'opencode/deepseek-v4.1-flash-free' }, 'PROMPT', 'ses_1')
    assert.strictEqual(inv.command, 'opencode')
    assert.deepStrictEqual(inv.args, [
      'run',
      '--standalone',
      '--agent',
      'lntt-readonly',
      '--format',
      'json',
      '-m',
      'opencode/deepseek-v4.1-flash-free',
      '-s',
      'ses_1',
    ])
    assert.strictEqual(inv.stdin, 'PROMPT')
    const config = JSON.parse(inv.env.OPENCODE_CONFIG_CONTENT as string)
    // Everything denied, then the read tools allowed: a tool opencode adds is denied too.
    assert.deepStrictEqual(config.agent['lntt-readonly'].permission, {
      '*': 'deny',
      read: 'allow',
      grep: 'allow',
      glob: 'allow',
      list: 'allow',
    })
  })

  it('refused: an agent it has no read-only mode for, an effort opencode cannot take', () => {
    assert.throws(() => headlessInvocation({ kind: 'codex' }, 'P'), /claude, opencode/)
    assert.throws(() => headlessInvocation({ kind: 'opencode', effort: 'high' }, 'P'), /effort/)
    assert.throws(() => headlessInvocation({ kind: 'opencode', model: 'deepseek' }, 'P'), /provider\/model/)
  })
})

describe('the reply', () => {
  it('claude: the result, the session and the cost', () => {
    const out = JSON.stringify({
      type: 'result',
      is_error: false,
      result: 'TEXT',
      session_id: 's1',
      total_cost_usd: 0.02,
    })
    assert.deepStrictEqual(parseReply('claude', out), { text: 'TEXT', session: 's1', cost: 0.02, tokens: null })
  })

  it('the tokens an agent used: input, cache written and read, output, reasoning', () => {
    const claude = JSON.stringify({
      result: 'r',
      session_id: 's',
      is_error: false,
      usage: {
        input_tokens: 4,
        cache_creation_input_tokens: 80374,
        cache_read_input_tokens: 79820,
        output_tokens: 1021,
      },
    })
    assert.strictEqual(parseReply('claude', claude).tokens, 161219)
    const line = (o: object) => JSON.stringify(o)
    const opencode = [
      line({
        type: 'step_finish',
        sessionID: 'ses_1',
        part: { tokens: { input: 1423, output: 166, reasoning: 101, cache: { read: 10, write: 0 } } },
      }),
      line({ type: 'text', sessionID: 'ses_1', part: { messageID: 'm', type: 'text', text: 'r' } }),
      line({
        type: 'step_finish',
        sessionID: 'ses_1',
        part: { tokens: { input: 200, output: 20, reasoning: 0, cache: { read: 0, write: 0 } } },
      }),
    ].join('\n')
    assert.strictEqual(parseReply('opencode', opencode).tokens, 1920)
  })

  it('claude: an error is an error', () => {
    const out = JSON.stringify({ type: 'result', is_error: true, result: 'Credit balance too low', session_id: 's1' })
    assert.throws(() => parseReply('claude', out), /Credit balance too low/)
  })

  it('opencode: the text of the last message, its session, no cost', () => {
    const line = (o: object) => JSON.stringify(o)
    const out = [
      line({ type: 'step_start', sessionID: 'ses_1', part: { messageID: 'm1' } }),
      line({ type: 'text', sessionID: 'ses_1', part: { messageID: 'm1', type: 'text', text: 'thinking aloud' } }),
      line({ type: 'text', sessionID: 'ses_1', part: { messageID: 'm2', type: 'text', text: 'first' } }),
      line({ type: 'text', sessionID: 'ses_1', part: { messageID: 'm2', type: 'text', text: 'second' } }),
    ].join('\n')
    assert.deepStrictEqual(parseReply('opencode', out), {
      text: 'first\nsecond',
      session: 'ses_1',
      cost: null,
      tokens: null,
    })
  })

  it('opencode: an error event, or no text at all, is an error', () => {
    const error = JSON.stringify({
      type: 'error',
      sessionID: '',
      error: { message: 'Expected a string starting with "ses"' },
    })
    assert.throws(() => parseReply('opencode', error), /starting with "ses"/)
    assert.throws(() => parseReply('opencode', ''), /no reply/)
  })

  it('output that is not what the agent prints says which agent and what it printed', () => {
    assert.throws(() => parseReply('claude', 'Error: not logged in'), /claude printed no JSON: Error: not logged in/)
    assert.throws(() => parseReply('claude', ''), /claude printed no JSON/)
    assert.throws(
      () => parseReply('opencode', '{"type":"text"}\nboom'),
      /opencode printed a line that is not JSON: boom/,
    )
  })

  it('claude: a reply with no result is an error, not an empty review', () => {
    assert.throws(() => parseReply('claude', JSON.stringify({ is_error: false, session_id: 's' })), /no result/)
  })
})
