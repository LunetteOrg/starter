import { assert, describe, it } from '@effect/vitest'
import { mergeFindings } from './finding.ts'
import { parseFindings } from './reviewer-reply.ts'

describe('merging what several reviewers found', () => {
  const sonnet = { kind: 'claude', model: 'sonnet' }
  const deepseek = { kind: 'opencode', model: 'opencode/deepseek' }

  it('one finding per anchor, the higher severity, every reviewer that found it; by severity, then place', () => {
    const merged = mergeFindings([
      {
        lens: 'code',
        agent: sonnet,
        session: 's1',
        findings: [
          { severity: 'warning', path: 'b.ts', line: 4, what: 'w', action: 'a' },
          { severity: 'note', path: 'a.ts', line: 9, what: 'n', action: 'a' },
        ],
      },
      {
        lens: 'code',
        agent: deepseek,
        session: 'ses_2',
        findings: [{ severity: 'blocker', path: 'b.ts', line: 4, what: 'w, worse', action: 'a2' }],
      },
    ])
    assert.deepStrictEqual(
      merged.map((f) => [f.id, f.severity, f.path, f.line, f.foundBy.map((b) => b.agent)]),
      [
        ['f1', 'blocker', 'b.ts', 4, ['claude sonnet', 'opencode opencode/deepseek']],
        ['f2', 'note', 'a.ts', 9, ['claude sonnet']],
      ],
    )
    assert.strictEqual(merged[0]?.what, 'w, worse')
    assert.deepStrictEqual(merged[0]?.foundBy[1], {
      lens: 'code',
      agent: 'opencode opencode/deepseek',
      session: 'ses_2',
    })
  })

  it('findings without an anchor are kept apart, never merged with each other', () => {
    const none = { severity: 'note' as const, path: null, line: null, action: 'a' }
    const merged = mergeFindings([
      {
        lens: 'decisions',
        agent: sonnet,
        session: 's',
        findings: [
          { ...none, what: 'x' },
          { ...none, what: 'y' },
        ],
      },
    ])
    assert.strictEqual(merged.length, 2)
  })

  it("two reviewers at the same anchor and severity: the first one's words stay", () => {
    const sonnet = { kind: 'claude', model: 'sonnet' }
    const opus = { kind: 'claude', model: 'opus' }
    const merged = mergeFindings(
      [
        {
          lens: 'code',
          agent: sonnet,
          session: 's',
          findings: [{ severity: 'warning', path: 'a.ts', line: 1, what: 'first', action: 'a' }],
        },
        {
          lens: 'code',
          agent: opus,
          session: 'o',
          findings: [{ severity: 'warning', path: 'a.ts', line: 1, what: 'second', action: 'b' }],
        },
      ],
      4,
    )
    assert.deepStrictEqual(
      merged.map((f) => [f.id, f.what, f.foundBy.length]),
      [['f5', 'first', 2]],
    )
  })

  it('two reviewers at one anchor: pre-existing only when both mark it', () => {
    const agent = { kind: 'claude', model: 'haiku' } as const
    const merged = mergeFindings([
      { lens: 'code', agent, session: null, findings: parseFindings('- [warning] [pre-existing] a.ts:9 — w — a') },
      { lens: 'decisions', agent, session: null, findings: parseFindings('- [warning] a.ts:9 — w — a') },
    ])
    assert.strictEqual(merged[0]?.preexisting, undefined)
    const both = mergeFindings([
      { lens: 'code', agent, session: null, findings: parseFindings('- [note] [pre-existing] a.ts:9 — w — a') },
      { lens: 'decisions', agent, session: null, findings: parseFindings('- [warning] [pre-existing] a.ts:9 — w — a') },
    ])
    assert.deepStrictEqual([both[0]?.preexisting, both[0]?.severity], [true, 'warning'])
  })
})
