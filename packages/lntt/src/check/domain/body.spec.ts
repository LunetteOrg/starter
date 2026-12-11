import { assert, describe, it } from '@effect/vitest'
import { retrospectiveBlock, retrospectiveRules } from '../../pull-request/domain/retrospective.ts'
import { bodyLines } from '../../review/domain/endings.ts'
import { findingResults, openFindingsListed, retrospectiveResults, templatePath, templateResult } from './body.ts'

describe('the body of a pull request', () => {
  const data = {}
  const block = retrospectiveBlock(retrospectiveRules(data))

  it('with no body given, the retrospective is NOT RUN; a body with every label filled passes', () => {
    assert.strictEqual(retrospectiveResults({ data })[0]?.status, 'NOT RUN')
    const filled = block.replace(/:\*\*.*$/gm, ':** none')
    assert.strictEqual(retrospectiveResults({ data, body: { text: filled, from: 'stdin' } })[0]?.status, 'PASS')
  })

  it('the template holds the block lntt pr block prints; one edited fails, none is NOT RUN', () => {
    assert.strictEqual(templatePath({}), '.github/pull_request_template.md')
    assert.strictEqual(templatePath({ delivery: { pullRequest: { template: 'docs/pr.md' } } }), 'docs/pr.md')
    assert.strictEqual(templateResult('t.md', null, data).status, 'NOT RUN')
    assert.strictEqual(templateResult('t.md', `## Why\n\n${block.replaceAll('\n', '\r\n')}`, data).status, 'PASS')
    const edited = templateResult('t.md', block.replace(/\*\*[^*]+\*\*/, '**Other:**'), data)
    assert.strictEqual(edited.status, 'FAIL')
    assert.match(edited.message, /differs from the configuration/)
  })
})

describe('the review findings a body lists', () => {
  it('each says it was fixed, dropped with a reason or followed up by an issue', () => {
    const ended = [
      '- f1 [note] `a.ts:3` — what — fixed: abc1234',
      '- f2 [warning] [pre-existing] `c.md:2` — stale — dropped: the sentence dates it',
      '- f3 [blocker] (no anchor) — w — followed up: #12 (decided by a person)',
      '* **f4** `a.ts:3` - what - followed up: o/r#12',
      '1. [x] `f5` — a sentence that wraps',
      '   onto the next line — followed up: https://github.com/o/r/issues/12',
    ]
    assert.deepStrictEqual(openFindingsListed(ended.join('\n')), [])
    const open = [
      '- f1 [note] `a.ts:3` — what — open',
      '- f2 — what — dropped:',
      '- f3 — what — followed up: later',
      '- **f4**: it is not fixed yet',
      '- f5, f6: two notes',
      '- f9 [note] `a.ts:3` — the log says — fixed — and quotes `<!--` — open',
      '',
      'f7 is prose, and - f8 is too',
    ]
    assert.deepStrictEqual(openFindingsListed(open.join('\n')), ['f1', 'f2', 'f3', 'f4', 'f5', 'f9'])
  })

  it('a body written before the rule fails on the notes it left open, and passes on its rounds', () => {
    const before = [
      '## Review',
      '',
      '- **Round 1** (d651aec): 7 blocking, f1 to f7. Fixed in c4d2c51.',
      '',
      'Open notes:',
      '',
      '- **f41**: "the others its commands name" leaves the set of areas open.',
      '',
      '## Pre-existing findings',
      '',
      '- f38 `docs/adr/x.md:126` — the passage narrates how it got there',
      '  instead of the current state.',
    ].join('\r\n')
    const results = findingResults({ text: before, from: 'stdin' })
    assert.deepStrictEqual(
      results.map((r) => [r.status, r.message.split(' is listed')[0]]),
      [
        ['FAIL', 'stdin: f41'],
        ['FAIL', 'stdin: f38'],
      ],
    )
  })

  it('an item of the retrospective, of a comment or of a code block lists none', () => {
    const text = [
      '<!-- - f1 the template’s example -->',
      '```',
      '- f2 an output',
      '```',
      '<!-- retro:start -->',
      '- **Friction:**',
      '  - f31 of another pull request was never accepted',
      '<!-- retro:end -->',
      '- f3 after the block',
    ].join('\n')
    assert.deepStrictEqual(openFindingsListed(text), ['f3'])
    assert.deepStrictEqual(
      findingResults({ text: text.replace('- f3 after the block', ''), from: 'stdin' }).map((r) => r.status),
      ['PASS'],
    )
    assert.deepStrictEqual(findingResults(undefined), [], 'no body given')
  })

  it('reads the lines lntt review status --body prints', () => {
    const entry = { round: 1, severity: 'note', path: 'a.ts', line: 1, what: 'w', cited: null } as const
    const lines = bodyLines({ findings: [], preexisting: [] }, [
      { ...entry, id: 'f1', outcome: 'fixed', commit: 'abc1234', preexisting: true },
      { ...entry, id: 'f2', outcome: 'dropped', reason: 'r', decided: true },
      { ...entry, id: 'f3', outcome: 'followed-up', issue: 12 },
      { ...entry, id: 'f4', outcome: 'refuted', proof: 'p', reason: 'r' },
      { ...entry, id: 'f5', outcome: 'pre-existing', reason: 'r' },
    ])
    assert.strictEqual(lines.length, 5)
    assert.deepStrictEqual(openFindingsListed(lines.join('\n')), ['f5'])
  })
})
