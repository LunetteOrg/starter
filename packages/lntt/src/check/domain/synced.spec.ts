import { assert, describe, it } from '@effect/vitest'
import { HOOK_LABELS, INVALID } from '../../sync/domain/claude-settings.ts'
import { agentsMdResults, pluginResults, skillsResults, workflowsResults } from './synced.ts'

describe("lntt sync's areas", () => {
  it('the managed block passes when it matches its source, and says how to fix it when not', () => {
    assert.strictEqual(agentsMdResults(true)[0]?.status, 'PASS')
    assert.match(agentsMdResults(false)[0]?.message ?? '', /run pnpm exec lntt sync/)
  })

  it('a skill installed as lntt sync writes it passes; each one that is not says why, by its path', () => {
    assert.deepStrictEqual(
      skillsResults([{ path: '.agents/skills/review', state: 'ok' }]).map((r) => r.status),
      ['PASS'],
    )
    assert.deepStrictEqual(
      skillsResults([
        { path: '.agents/skills/review', state: 'ok' },
        { path: '.claude/skills/review', state: 'missing' },
        { path: '.claude/skills/old', state: 'unknown' },
        { path: '.agents/skills/decisions', state: 'clash' },
      ]).map((r) => `${r.status} ${r.path} ${r.message.split(';')[0]}`),
      [
        'FAIL .claude/skills/review not installed',
        'FAIL .claude/skills/old a stub of a skill @lntt/lntt does not have',
        "FAIL .agents/skills/decisions a skill of the project's own with the name of a shared skill",
      ],
    )
  })

  it('an edited stub has its own message', () => {
    assert.match(
      skillsResults([{ path: '.agents/skills/review', state: 'edited' }])[0]?.message ?? '',
      /^differs from the stub lntt sync writes/,
    )
  })

  it("the plugin's settings pass when every entry is in step; an entry that is not names its key and its state", () => {
    assert.strictEqual(pluginResults([{ key: 'enabledPlugins', state: 'ok' }])[0]?.status, 'PASS')
    const hook = Object.keys(HOOK_LABELS)[0] as string
    assert.deepStrictEqual(
      pluginResults([
        { key: 'enabledPlugins', state: 'off' },
        { key: 'extraKnownMarketplaces', state: 'missing' },
        { key: 'extraKnownMarketplaces', state: 'elsewhere' },
        { key: hook, state: 'edited' },
        { key: 'enabledPlugins', state: 'invalid' },
      ]).map((r) => r.message),
      [
        'enabledPlugins is not enabled; run pnpm exec lntt sync',
        'extraKnownMarketplaces is missing; run pnpm exec lntt sync',
        'extraKnownMarketplaces points elsewhere than the marketplace @lntt/lntt ships; run pnpm exec lntt sync',
        `${hook}: the ${HOOK_LABELS[hook]} hook differs from the one lntt sync writes; run pnpm exec lntt sync`,
        INVALID,
      ],
    )
  })
})

describe('the synced workflow lines', () => {
  it('a line in step passes; one that drifted fails, naming the fix; with none the area does not run', () => {
    const path = '.github/workflows/ci.yml'
    assert.deepStrictEqual(
      workflowsResults([
        { path, line: 6, inStep: true },
        { path, line: 9, inStep: false },
      ]).map((r) => `${r.status} ${r.area}/${r.check} ${r.path}:${r.line} ${r.message}`),
      [
        `PASS workflows/automated ${path}:6 the line holds delivery.automated as lntt sync writes it`,
        `FAIL workflows/automated ${path}:9 the line differs from delivery.automated; run pnpm exec lntt sync`,
      ],
    )
    assert.deepStrictEqual(
      workflowsResults([]).map((r) => `${r.status} ${r.message}`),
      ['NOT RUN no line of .github/workflows ends with # lntt sync: delivery.automated'],
    )
  })
})
