// `lntt check tests rules`: the patterns the project forbids in tests, each with the record behind it.

import { matchesGlob } from './glob.ts'
import type { Result } from './results.ts'
import { comment, isNew, read, result, type Scope } from './scope.ts'
import type { Rule } from './test-files.ts'
import type { Tree } from './tree.ts'

export function rules(s: Scope): Result[] {
  if (s.config.rules.length === 0) return [result('rules', 'NOT RUN', null, null, 'tests.rules is not configured')]
  const out: Result[] = []
  for (const rule of s.config.rules) out.push(...checkRule(s, rule))
  return out
}

// How a heading becomes the fragment of a link to it.
function slug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-')
}

// The record behind a rule: its file, and the heading its fragment names.
export function recordMissing(tree: Tree, anchor: string): string | null {
  const hash = anchor.indexOf('#')
  const path = hash < 0 ? anchor : anchor.slice(0, hash)
  const fragment = hash < 0 ? undefined : anchor.slice(hash + 1)
  const text = tree.text(path)
  if (text === null) return 'the record behind the rule is not there'
  if (fragment === undefined || fragment === '') return null
  let wanted: string
  try {
    wanted = decodeURIComponent(fragment).toLowerCase()
  } catch {
    wanted = fragment.toLowerCase()
  }
  // Slugs as GitHub makes them: a repeated heading takes -1, -2; fenced lines are no heading.
  const seen = new Map<string, number>()
  const slugs = new Set<string>()
  let fence: string | null = null
  for (const line of text.split('\n')) {
    // CommonMark: a fence opens on a run of three or more ` or ~ and closes on a bare
    // run of the same character at least as long.
    if (fence === null) {
      const open = /^ {0,3}(`{3,}(?!.*`)|~{3,})/.exec(line)?.[1]
      if (open) {
        fence = open
        continue
      }
    } else {
      const close = /^ {0,3}(`+|~+)\s*$/.exec(line)?.[1]
      if (close && close[0] === fence[0] && close.length >= fence.length) fence = null
      continue
    }
    if (fence !== null || !/^ {0,3}#{1,6}(?:\s|$)/.test(line)) continue
    const base = slug(
      line
        .replace(/^\s*#{1,6}\s*/, '')
        .replace(/\s+#+\s*$/, '')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1'),
    )
    const n = seen.get(base) ?? 0
    seen.set(base, n + 1)
    slugs.add(n === 0 ? base : `${base}-${n}`)
  }
  return slugs.has(wanted) ? null : `the record has no heading #${fragment}`
}

function checkRule(s: Scope, rule: Rule): Result[] {
  const where = `rule ${rule.name} (${rule.anchor})`
  const missing = recordMissing(s.tree, rule.anchor)
  if (missing) return [result('rules', 'FAIL', null, null, `${where}: ${missing}`)]
  if (rule.assertedBy !== null) {
    const there = s.tree.isFile(rule.assertedBy) || s.files.some((f) => f.startsWith(`${rule.assertedBy}/`))
    if (!there) {
      return [result('rules', 'FAIL', rule.assertedBy, null, `${where}: the test that asserts it is not there`)]
    }
    return [
      result('rules', 'INFO', rule.assertedBy, null, `${where} is asserted by ${rule.assertedBy}: not checked again`),
    ]
  }
  let pattern: RegExp
  try {
    pattern = new RegExp(rule.pattern)
  } catch (error) {
    return [
      result(
        'rules',
        'FAIL',
        null,
        null,
        `${where}: the pattern is not a regular expression (${(error as Error).message})`,
      ),
    ]
  }
  const files = s.touchedTests.filter((f) => rule.files.length === 0 || rule.files.some((g) => matchesGlob(f, g)))
  const found: Result[] = []
  for (const file of files) {
    read(s.tree, file).forEach((line, i) => {
      if (comment(line) || !pattern.test(line) || !isNew(s, file, i + 1)) return
      found.push(result('rules', 'FAIL', file, i + 1, `${where}: ${rule.message ?? `matches ${rule.pattern}`}`))
    })
  }
  return found.length > 0 ? found : [result('rules', 'PASS', null, null, `${where}: ${files.length} files, no match`)]
}
