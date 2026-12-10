// `lntt check tests focus`: .only, a new .skip or todo, a test with no assertion.

import type { Result } from './results.ts'
import { comment, isNew, read, result, type Scope, TEST_CALL } from './scope.ts'

const ONLY = /\b(?:describe|it|test|suite)\.only\b|\b(?:fit|fdescribe)\s*\(/
const SKIP = /\b(?:describe|it|test|suite)\.skip\b|\b(?:xit|xtest|xdescribe)\s*\(|\bt\.skip\s*\(|\bskip\s*:\s*true\b/
const TODO = /\b(?:describe|it|test|suite)\.todo\b|\bt\.todo\s*\(/
const ASSERTION =
  /\b(?:expect|assert)\w*\s*[.(]|\bassert\b|\bt\.\w*(?:assert|equal|ok|throws|rejects|snapshot|match)\w*\s*\(|\.should\b|\b\w*(?:assert|expect|verify|check)\w*\s*\(/i

// The text of the call opened at `from` (the index of its opening parenthesis), strings
// and comments left in: only the balance of the brackets matters to find its end.
function callBody(text: string, from: number): string {
  let depth = 0
  let quote: string | null = null
  for (let i = from; i < text.length; i++) {
    const c = text[i] as string
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = null
      continue
    }
    if (c === '"' || c === "'" || c === '`') quote = c
    else if (c === '(') depth++
    else if (c === ')' && --depth === 0) return text.slice(from, i + 1)
  }
  return text.slice(from)
}

// The line without the text of its string literals: a test named 'it.only is rejected'
// has no .only.
function withoutStrings(line: string): string {
  return line.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '$1$1')
}

// A run-time `t.skip('reason')` decides in the test that this run proves nothing and says
// why (a provider's usage limit): the reason is a string literal with text in it. A bare
// `t.skip()`, a `t.skip(reason)` with a variable, an empty string or a template that
// opens with a placeholder is the skip the check rejects. Only the reasoned call is cut.
const REASONED_SKIP = /\bt\.skip\s*\(\s*(['"`])\s*(?!\$\{)[^\s'"`](?:\\.|(?!\1)[^\\])*\1/g

export function focus(s: Scope): Result[] {
  const out: Result[] = []
  for (const file of s.touchedTests) {
    const lines = read(s.tree, file)
    lines.forEach((line, i) => {
      if (comment(line)) return
      const n = i + 1
      // A reasoned run-time skip is no new skip: its `t.skip(` is cut before the match.
      const code = withoutStrings(line.replace(REASONED_SKIP, '""'))
      if (ONLY.test(code)) {
        out.push(result('focus', 'FAIL', file, n, '.only: the rest of the file does not run'))
      } else if (SKIP.test(code) && isNew(s, file, n)) {
        out.push(
          result(
            'focus',
            'FAIL',
            file,
            n,
            "a skipped test: fix it or delete it (a skipIf, or a run-time t.skip('reason') with a written reason, is fine)",
          ),
        )
      } else if (TODO.test(code) && isNew(s, file, n)) {
        out.push(result('focus', 'FAIL', file, n, 'a todo test: a test that does not exist yet'))
      }
    })
    // A test call with no assertion in it.
    const extra =
      s.config.assertions.length > 0
        ? new RegExp(`\\b(?:${s.config.assertions.join('|').replace(/\$/g, '\\$')})\\s*\\(`)
        : null
    const text = lines.join('\n')
    const starts = [...lines.entries()]
      .filter(
        ([i, l]) =>
          TEST_CALL.test(l) &&
          !SKIP.test(withoutStrings(l)) &&
          !TODO.test(withoutStrings(l)) &&
          !ONLY.test(withoutStrings(l)) &&
          isNew(s, file, i + 1),
      )
      .map(([i, l]) => {
        const offset = lines.slice(0, i).join('\n').length + (i > 0 ? 1 : 0)
        return {
          line: i + 1,
          at: offset + Math.max(l.indexOf('(', l.search(/\b(?:it|test)\b/)), 0),
        }
      })
    for (const start of starts) {
      const body = callBody(text, start.at)
      // a call carrying only a title (a table-driven title, a todo by another name) has no body
      if (!/=>|\bfunction\b/.test(body)) continue
      if (!ASSERTION.test(body) && !extra?.test(body)) {
        out.push(
          result('focus', 'FAIL', file, start.line, 'a test with no assertion: it passes whatever the code does'),
        )
      }
    }
  }
  if (!out.some((r) => r.status === 'FAIL')) {
    out.push(
      result(
        'focus',
        'PASS',
        null,
        null,
        `${s.touchedTests.length} test files: no .only, no new .skip or todo, every test asserts`,
      ),
    )
  }
  return out
}
