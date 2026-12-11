// What a reviewer answered, read line by line: its findings, and the lines that cannot be read.

import type { Finding, Severity } from './finding.ts'

// `- [severity] path:line — what — action`, an em dash or a spaced hyphen between the
// fields; `(no anchor)` in place of the anchor. Backticks and bold around the severity
// or the anchor, which models add, are dropped first, and so is a parenthesis after the
// anchor (a section, a key). `[pre-existing]` may follow the severity. Other lines are
// the reviewer talking.
const SEVERITY = /^\s*[-*]\s*\[(blocker|warning|note)\](?:\s*\[([Pp]re-existing)\])?\s+(.+)$/
const SEPARATOR = /\s+(?:—|–|-)\s+/
const NO_ANCHOR = /^\(no anchor\)(?:\s+\([^)]*\))?\s+(?:—|–|-)\s+(.+)$/
// The note the brief asks for when a check could not run, which has no anchor to name.
const NOT_CHECKED = /^not checked:/i
// A finding may name several places (`a.md:24-32 e :34-37`, `a.md:1 and b.md:2`): the
// words between them are not places.
const JOINERS = new Set(['e', 'and', 'et', 'y', '&', '+', 'also'])
const MASK = '\u0000'
const pathLike = (token: string): boolean => /\/|\.\w|:\d/.test(token)

interface Line {
  severity: Severity
  preexisting: boolean
  // The first place, or null; the others it names follow it.
  anchor: string | null
  also: string[]
  // Everything after the anchor: `what — action`.
  whole: string
}

function readLine(raw: string): Line | null {
  const m = SEVERITY.exec(unwrap(raw))
  if (!m) return null
  const severity = m[1] as Severity
  const preexisting = m[2] !== undefined
  const rest = m[3] as string
  const none = NO_ANCHOR.exec(rest)
  if (none) return { severity, preexisting, anchor: null, also: [], whole: none[1] as string }
  // A place between backticks is one token, spaces included (a path with a space): its
  // whitespace is masked, with the same length, while the head is cut and split, then restored.
  // A span opens at a word start and closes at a word end (bold stars aside); any other backtick is stray text.
  const masked = rest.replace(/(?<![^\s*])`[^`]*`(?![^\s,;)*])/g, (span) => span.replace(/\s/g, MASK))
  const sep = SEPARATOR.exec(masked)
  if (!sep) return NOT_CHECKED.test(rest) ? { severity, preexisting, anchor: null, also: [], whole: rest } : null
  const head = masked.slice(0, sep.index)
  const tokens = head
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[`*]/g, '')
    .split(/\s+/)
    .map((t) => t.replace(/,+$/, '').replaceAll(MASK, ' '))
    .filter((t) => t !== '' && !JOINERS.has(t.toLowerCase()))
  const whole = rest.slice(sep.index + sep[0].length)
  // A head that is not a place at all is a finding with no anchor, whole.
  if (tokens.length === 0 || !pathLike(tokens[0] as string))
    return { severity, preexisting, anchor: null, also: [], whole: rest }
  return { severity, preexisting, anchor: tokens[0] as string, also: tokens.slice(1), whole }
}

// The action is what follows the last separator, when there is one more; otherwise the
// whole text is the finding and the action stays empty.
const LAST_SEPARATOR = /^(.+)\s+(?:—|–|-)\s+(.+)$/

function unwrap(line: string): string {
  return line.replace(/^(\s*[-*]\s*)\*\*(\[\w+\])\*\*/, '$1$2').replace(/(\]\s+)[`*]+([^\s`*]+)[`*]+(?=\s)/, '$1$2')
}

// The reply of a reviewer that found nothing, wrapped in whatever markdown it adds.
export function isNoFindings(text: string): boolean {
  return /^no findings\.?$/i.test(text.replace(/[`*_]/g, '').trim())
}

// A finding line starts with a bullet and a severity in brackets; models wrap long ones,
// so the lines after it, up to the next bullet or a blank line, belong to it.
const FINDING_START = /^\s*[-*]\s*(\*\*)?\[(blocker|warning|note)\]/

function findingLines(text: string): string[] {
  const out: string[] = []
  let open = false
  for (const raw of text.split('\n')) {
    if (FINDING_START.test(raw)) {
      out.push(raw.trim())
      open = true
    } else if (open && raw.trim() !== '' && !/^\s*[-*#]/.test(raw)) {
      out[out.length - 1] = `${out[out.length - 1]} ${raw.trim()}`
    } else open = false
  }
  return out
}

// Finding lines that do not read as `[severity] anchor — what — action`: they are
// reported apart, in full, and the readable ones of the reply stand.
export function unreadableLines(text: string): string[] {
  return findingLines(text).filter((line) => !readLine(line))
}

export function unreadableFindings(text: string): number {
  return unreadableLines(text).length
}

export function parseFindings(text: string): Finding[] {
  const findings: Finding[] = []
  for (const raw of findingLines(text)) {
    const line = readLine(raw)
    if (!line) continue
    const { severity, anchor, whole } = line
    const split = LAST_SEPARATOR.exec(whole)
    const said = split ? (split[1] as string) : whole
    const what = line.also.length > 0 ? `${said.trim()} (also ${line.also.join(', ')})` : said
    const action = split ? (split[2] as string) : ''
    // A range, a column or a list of lines (`a.ts:12-15`, `:12:5`, `:12,14`) names its first.
    const at = anchor === null ? null : /^(.+?)(?::(\d+)(?:[-–,:]\d+)*)?$/.exec(anchor)
    findings.push({
      severity,
      path: at ? (at[1] as string) : null,
      line: at?.[2] ? Number(at[2]) : null,
      what: what.trim(),
      action: action.trim(),
      ...(line.preexisting ? { preexisting: true as const } : {}),
    })
  }
  return findings
}
