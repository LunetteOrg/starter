import { assert, describe, it } from '@effect/vitest'
import { addedLinesOf, parseNameStatus } from './diff.ts'

describe('what git says of a change', () => {
  it('a diff with no context gives the lines each file gains; a new file is added whole', () => {
    const diff = [
      'diff --git a/src/a.ts b/src/a.ts',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -3 +3,2 @@',
      '+x',
      '+y',
      '@@ -9,0 +11 @@',
      '+z',
      'diff --git a/gone.ts b/gone.ts',
      '+++ /dev/null',
    ].join('\n')
    assert.deepStrictEqual(
      [...addedLinesOf(diff, [['new.ts', 2]]).entries()].map(([f, lines]) => [f, [...lines]]),
      [
        ['new.ts', [1, 2]],
        ['src/a.ts', [3, 4, 11]],
      ],
    )
  })

  it('git diff --name-status reads as the status, the path, and the path it was renamed from', () => {
    assert.deepStrictEqual(parseNameStatus('A\tnew.md\nR087\ta.md\tb.md\n'), [
      { status: 'A', path: 'new.md', from: null },
      { status: 'R', path: 'b.md', from: 'a.md' },
    ])
  })
})
