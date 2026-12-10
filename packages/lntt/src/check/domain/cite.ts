// What is on a line of the project (`lntt check cite`, and the findings of lntt review): an anchor
// `path:line` as models write it, where it points, and what the line reads.

import type { Paths } from './paths.ts'
import type { Result } from './results.ts'

export type Cited = { text: string | null } | { missing: string; what: 'file' | 'line' }

// An anchor's line, written as models write it: `:12`, a range `:12-15` or `:12–15`, a
// column `:12:5`, a list `:12,14`; each names its first line.
export const ANCHOR_LINE = /^(.+?):(\d+)(?:[-–,:]\d+)*$/

// Where an anchor points: the file, null when it is outside the root, and the line.
export function citeTarget(
  paths: Pick<Paths, 'isAbsolute' | 'join' | 'relative'>,
  root: string,
  anchor: string,
  line: number | null,
): { file: string | null; at: number | null } {
  const m = ANCHOR_LINE.exec(anchor)
  const path = (m ? (m[1] as string) : anchor).replace(/#.*$/, '')
  const at = line ?? (m ? Number(m[2]) : null)
  const rel = paths.isAbsolute(path) ? paths.relative(root, path) : path
  return { file: rel.startsWith('..') ? null : paths.join(root, rel), at }
}

// What the line reads, from the file's text, or null when it is not a file.
export function citeText(text: string | null, at: number | null): Cited {
  if (text === null) return { missing: 'no such file', what: 'file' }
  if (at === null) return { text: null }
  const lines = text.replace(/\n$/, '').split('\n')
  if (at < 1 || at > lines.length)
    return {
      missing: `no line ${at}: the file has ${lines.length} line${lines.length === 1 ? '' : 's'}`,
      what: 'line',
    }
  return { text: (lines[at - 1] as string).trim() }
}

// `lntt check cite`: the result of one anchor `path:line`, from what is on the line.
export function citeResult(path: string, line: number, found: Cited): Result {
  return {
    area: 'cite',
    check: 'line',
    status: 'missing' in found ? 'FAIL' : 'PASS',
    path,
    line,
    message: 'missing' in found ? found.missing : (found.text ?? ''),
  }
}
