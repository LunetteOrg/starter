import { assert, describe, it } from '@effect/vitest'
import { agentLabel, providerOf, timerMs } from './agent.ts'

describe('an agent', () => {
  it('an agent label names the agent and its model', () => {
    assert.strictEqual(agentLabel({ kind: 'claude', model: 'sonnet', effort: 'high' }), 'claude sonnet (high)')
    assert.strictEqual(agentLabel({ kind: 'opencode', model: 'mistral/devstral' }), 'opencode mistral/devstral')
    assert.strictEqual(agentLabel({ kind: 'claude' }), 'claude')
  })

  it('the provider is the part of the model before the slash; claude is one provider', () => {
    assert.strictEqual(providerOf({ kind: 'claude', model: 'sonnet' }), 'anthropic')
    assert.strictEqual(providerOf({ kind: 'opencode', model: 'opencode/glm-5.3-flash-free' }), 'opencode')
    assert.strictEqual(providerOf({ kind: 'opencode', model: 'mistral/devstral' }), 'mistral')
    assert.strictEqual(providerOf({ kind: 'opencode' }), 'opencode')
  })

  it('a delay past what a timer can hold is held at the maximum, not fired at once', () => {
    assert.strictEqual(timerMs(60 * 60_000), 3_600_000)
    assert.strictEqual(timerMs(1e12), 2 ** 31 - 1)
  })
})
