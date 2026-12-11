import { readFileSync } from 'node:fs'
import { assert, describe, it } from '@effect/vitest'
import { isNoFindings, parseFindings, unreadableFindings } from './reviewer-reply.ts'

describe('the findings a reviewer writes', () => {
  it('one line each: severity, anchor, what, action; anything else is ignored', () => {
    const text = [
      'I read the diff.',
      '- [blocker] src/a.ts:12 — the batch stops halfway — read every issue first',
      '- [note] (no anchor) — no ADR for the runner — write one',
      '- [warning] docs/x.md — a heading without a line — cite the anchor',
      '- [nit] src/a.ts:3 — not a severity — ignored',
    ].join('\n')
    assert.deepStrictEqual(parseFindings(text), [
      {
        severity: 'blocker',
        path: 'src/a.ts',
        line: 12,
        what: 'the batch stops halfway',
        action: 'read every issue first',
      },
      { severity: 'note', path: null, line: null, what: 'no ADR for the runner', action: 'write one' },
      {
        severity: 'warning',
        path: 'docs/x.md',
        line: null,
        what: 'a heading without a line',
        action: 'cite the anchor',
      },
    ])
  })

  it('a plain hyphen also separates the fields; "no findings" is none', () => {
    assert.deepStrictEqual(parseFindings('- [warning] a.ts:1 - x - y'), [
      { severity: 'warning', path: 'a.ts', line: 1, what: 'x', action: 'y' },
    ])
    assert.deepStrictEqual(parseFindings('no findings'), [])
  })

  it('a column, an en-dash range or a list of lines names the first line', () => {
    assert.deepStrictEqual(
      parseFindings('- [note] a.ts:12:5 — x — y\n- [note] b.ts:3–7 — x — y\n- [note] c.ts:4,9 — x — y').map((f) => [
        f.path,
        f.line,
      ]),
      [
        ['a.ts', 12],
        ['b.ts', 3],
        ['c.ts', 4],
      ],
    )
  })

  it('a range of lines names its first; a parenthesis after the anchor is not the finding', () => {
    const text = '- [blocker] `.agents/config.jsonc:54-72` (`delivery.review`) — off — restore'
    assert.strictEqual(unreadableFindings(text), 0)
    assert.deepStrictEqual(
      parseFindings(text).map((f) => [f.path, f.line, f.what, f.action]),
      [['.agents/config.jsonc', 54, 'off', 'restore']],
    )
  })

  it('an anchor in backticks or bold is read as the anchor', () => {
    assert.deepStrictEqual(
      parseFindings('- [warning] `src/a.ts:12` — x — y\n- **[blocker]** **b.ts:3** — z — w').map((f) => [
        f.severity,
        f.path,
        f.line,
      ]),
      [
        ['warning', 'src/a.ts', 12],
        ['blocker', 'b.ts', 3],
      ],
    )
  })

  it('only an explicit "no findings" is none; a reply in another shape is not a clean review', () => {
    assert.strictEqual(isNoFindings('no findings'), true)
    assert.strictEqual(isNoFindings('  **No findings.**  '), true)
    assert.strictEqual(isNoFindings(''), false)
    assert.strictEqual(isNoFindings('The change looks fine to me.'), false)
  })

  it('a finding wrapped over several lines is one finding', () => {
    const text = [
      '- [warning] packages/lntt/src/review.ts:195 — `verifiersFor` returns the finders',
      '  when every other verifier is optional, which the comment',
      '  does not say — say it in the comment',
      '- [note] a.ts:1 — short — fix',
    ].join('\n')
    assert.deepStrictEqual(
      parseFindings(text).map((f) => [f.path, f.line, f.what, f.action]),
      [
        [
          'packages/lntt/src/review.ts',
          195,
          '`verifiersFor` returns the finders when every other verifier is optional, which the comment does not say',
          'say it in the comment',
        ],
        ['a.ts', 1, 'short', 'fix'],
      ],
    )
  })

  it('a finding line that cannot be read makes the reply unreadable, even beside readable ones', () => {
    assert.strictEqual(unreadableFindings('- [warning] a.ts:1 — x — y\n- [blocker] something went wrong'), 1)
    assert.strictEqual(unreadableFindings('- [warning] a.ts:1 — x — y\nSome closing words.'), 0)
  })

  it('a finding line may name several places: the first is the anchor, the others go with the finding', () => {
    const lines = [
      '- [warning] a.md:24-32 e :34-37 — what — act',
      '- [warning] a.md:24-32, :34-37 — what — act',
      '- [warning] a.md:24-32 and b.md:2 — what — act',
      '- [warning] `a.md:24-32` e `:34-37` — what — act',
    ]
    for (const line of lines) assert.strictEqual(unreadableFindings(line), 0, line)
    assert.deepStrictEqual(
      parseFindings(lines.join('\n')).map((f) => [f.path, f.line, f.what, f.action]),
      [
        ['a.md', 24, 'what (also :34-37)', 'act'],
        ['a.md', 24, 'what (also :34-37)', 'act'],
        ['a.md', 24, 'what (also b.md:2)', 'act'],
        ['a.md', 24, 'what (also :34-37)', 'act'],
      ],
    )
  })

  it('an anchor between backticks is read whole, spaces included, and the places after it still are', () => {
    const lines = [
      '- [warning] `a dir/b c.md:3` — what — act',
      '- [warning] `a dir/b c.md:3` e `x y.md:5` — what — act',
      '- [warning] [pre-existing] `docs/my notes.md:12` (the intro) — what — act',
      '- [warning] `a - b.md:7` — what — act',
      '- [warning] `a b.md:1`, `c d.md:2` — what — act',
      '- [warning] **`e f.md:4`** — what — act',
    ]
    for (const line of lines) assert.strictEqual(unreadableFindings(line), 0, line)
    assert.deepStrictEqual(
      parseFindings(lines.join('\n')).map((f) => [f.path, f.line, f.what, f.action]),
      [
        ['a dir/b c.md', 3, 'what', 'act'],
        ['a dir/b c.md', 3, 'what (also x y.md:5)', 'act'],
        ['docs/my notes.md', 12, 'what', 'act'],
        ['a - b.md', 7, 'what', 'act'],
        ['a b.md', 1, 'what (also c d.md:2)', 'act'],
        ['e f.md', 4, 'what', 'act'],
      ],
    )
    for (const f of parseFindings(lines.join('\n'))) {
      for (const field of [f.path, f.what, f.action]) assert.strictEqual(field?.includes('\u0000'), false, field ?? '')
    }
  })

  it('a backtick that does not open a span at a word start masks nothing', () => {
    const lines = [
      '- [warning] a.md:3` — what `x` — act',
      '- [warning] a.md:3 — the `x y — act',
      '- [warning] a.md:3 — the `` and `x y` — act',
      '- [warning] `a.ts:3` — use `a - b` — act',
      // a star glued to a word counts as a bold star: the span may be masked, and the finding reads the same
      '- [warning] a.md:3 — 2*`x y` — act',
    ]
    assert.deepStrictEqual(
      parseFindings(lines.join('\n')).map((f) => [f.path, f.line, f.what, f.action]),
      [
        ['a.md', 3, 'what `x`', 'act'],
        ['a.md', 3, 'the `x y', 'act'],
        ['a.md', 3, 'the `` and `x y`', 'act'],
        ['a.ts', 3, 'use `a - b`', 'act'],
        ['a.md', 3, '2*`x y`', 'act'],
      ],
    )
  })

  it('a line with no path-like token before the separator is a finding with no anchor', () => {
    const line = '- [note] not checked: needs `pnpm ci:local --list`. Verify the step — it was not run.'
    assert.strictEqual(unreadableFindings(line), 0)
    assert.deepStrictEqual(
      parseFindings(line).map((f) => [f.severity, f.path, f.line, f.what, f.action]),
      [['note', null, null, 'not checked: needs `pnpm ci:local --list`. Verify the step', 'it was not run.']],
    )
  })

  it('a head with one token that is no place has no anchor', () => {
    assert.deepStrictEqual(
      parseFindings('- [blocker] something — x — y').map((f) => [f.path, f.what, f.action]),
      [[null, 'something — x', 'y']],
    )
  })

  it('a `not checked:` note with no separator is a finding with no anchor; other lines with none stay unreadable', () => {
    const line = '- [note] not checked: needs `pnpm ci:local --list`. Verify the step.'
    assert.strictEqual(unreadableFindings(line), 0)
    assert.deepStrictEqual(
      parseFindings(line).map((f) => [f.path, f.what, f.action]),
      [[null, 'not checked: needs `pnpm ci:local --list`. Verify the step.', '']],
    )
    assert.strictEqual(unreadableFindings('- [note] checked it, all fine'), 1)
  })

  it('a finding whose action follows a semicolon, or has none, is still a finding', () => {
    assert.deepStrictEqual(
      parseFindings('- [note] a.ts:3 — the guard is untested; add a case').map((f) => [f.what, f.action]),
      [['the guard is untested; add a case', '']],
    )
    assert.deepStrictEqual(
      parseFindings('- [warning] a.ts:3 — x — y — z').map((f) => [f.what, f.action]),
      [['x — y', 'z']],
    )
  })

  it('only a line with no anchor or no separator is unreadable', () => {
    assert.strictEqual(unreadableFindings('- [warning] something is off'), 1)
    assert.strictEqual(unreadableFindings('- [warning] a.ts:1 — something is off'), 0)
  })

  it('the reply a real reviewer gave in round 5 reads whole: eleven findings', () => {
    const reply = readFileSync(new URL('../../../test/fixtures/review-reply-round5-tests.txt', import.meta.url), 'utf8')
    assert.strictEqual(unreadableFindings(reply), 0)
    assert.strictEqual(parseFindings(reply).length, 11)
  })

  it('the reviewer marks it after the severity; a line without the mark is read as before', () => {
    const [marked, plain] = parseFindings(
      '- [warning] [pre-existing] docs/adr/x.md:51 — Orca 1.2 is stale — update it\n- [warning] a.ts:3 — w — a',
    )
    assert.deepStrictEqual(marked, {
      severity: 'warning',
      path: 'docs/adr/x.md',
      line: 51,
      what: 'Orca 1.2 is stale',
      action: 'update it',
      preexisting: true,
    })
    assert.strictEqual(plain?.preexisting, undefined)
    assert.strictEqual(parseFindings('- **[blocker]** [Pre-existing] `a.ts:2` — b — a')[0]?.preexisting, true)
    assert.deepStrictEqual(parseFindings('- [pre-existing] a.ts:1 — w — a'), [], 'the mark is no severity')
  })
})
