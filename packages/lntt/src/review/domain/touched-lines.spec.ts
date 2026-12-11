import { assert, describe, it } from '@effect/vitest'
import { touchedLines } from './touched-lines.ts'

describe('the lines a branch wrote', () => {
  it('the new side of each hunk of a diff with no context, by file; a deletion writes none', () => {
    const touched = touchedLines(
      [
        'diff --git a/a.ts b/a.ts',
        '--- a/a.ts',
        '+++ b/a.ts',
        '@@ -1 +1 @@',
        '-x',
        '+y',
        '@@ -5,0 +6,2 @@',
        '+p',
        '+++ an added line that reads like a header',
        '@@ -20,3 +21,0 @@',
        '-gone',
        // A header with no `+++` (a rename, a binary file) names no file: a hunk after it is no a.ts line.
        'diff --git a/old.bin b/moved.bin',
        'similarity index 100%',
        '@@ -1 +40 @@',
        'diff --git a/new.md b/new.md',
        'new file mode 100644',
        '--- /dev/null',
        '+++ b/new.md',
        '@@ -0,0 +1,3 @@',
        '+1',
        '+2',
        '+3',
        'diff --git a/gone.ts b/gone.ts',
        '--- a/gone.ts',
        '+++ /dev/null',
        '@@ -1 +0,0 @@',
        '-z',
        // As git writes them: a path with a space ends with a tab, one with a quote is quoted.
        'diff --git a/sp ace.md b/sp ace.md',
        '--- a/sp ace.md\t',
        '+++ b/sp ace.md\t',
        '@@ -2 +2 @@',
        '-a',
        '+b',
        'diff --git "a/q\\"t.md" "b/q\\"t.md"',
        '--- "a/q\\"t.md"',
        '+++ "b/q\\"t.md"',
        '@@ -1 +1 @@',
        '-x',
        '+y',
      ].join('\n'),
    ) as Map<string, Set<number>>
    const untouched = (path: string, line: number) => !touched.get(path)?.has(line)
    assert.deepStrictEqual([...(touched.get('a.ts') ?? [])], [1, 6, 7])
    assert.deepStrictEqual([...(touched.get('new.md') ?? [])], [1, 2, 3])
    assert.deepStrictEqual([...(touched.get('sp ace.md') ?? [])], [2])
    assert.deepStrictEqual([...(touched.get('q"t.md') ?? [])], [1])
    assert.deepStrictEqual([...touched.keys()], ['a.ts', 'new.md', 'sp ace.md', 'q"t.md'])
    assert.strictEqual(untouched('a.ts', 2), true)
    assert.strictEqual(untouched('other.ts', 1), true)
  })

  it('a header it cannot read, or with another prefix, makes the diff unreadable: no line is untouched', () => {
    assert.strictEqual(touchedLines('diff --git "a/x" "b/x"\n--- "a/x\n+++ "b/\\q"\n@@ -1 +1 @@'), null)
    assert.strictEqual(touchedLines('diff --git x x\n--- x\n+++ x\n@@ -1 +1 @@'), null)
  })
})
