// What git says of a change, read: the lines each file gains, and the files it touches.

// The lines each file gains, from the diff (`git diff -U0`) and the files not yet tracked, which
// are added whole: `untracked` gives each its number of lines.
export function addedLinesOf(diff: string, untracked: [string, number][]): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>()
  for (const [f, n] of untracked) out.set(f, new Set(Array.from({ length: n }, (_, i) => i + 1)))
  let file: string | null = null
  for (const line of diff.split('\n')) {
    const header = /^\+\+\+ (?:b\/(.+)|\/dev\/null)$/.exec(line)
    if (header) {
      file = header[1] ?? null
      if (file) out.set(file, new Set())
      continue
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (hunk && file) {
      const start = Number(hunk[1])
      const count = hunk[2] === undefined ? 1 : Number(hunk[2])
      for (let i = 0; i < count; i++) out.get(file)?.add(start + i)
    }
  }
  return out
}

// A file a change touches: how (A, M, D, R, C), where it is, and where it was when it moved.
export interface Touched {
  status: string
  path: string
  from: string | null
}

// `git diff --name-status -M` as touched files.
export function parseNameStatus(text: string): Touched[] {
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [status, a, b] = line.split('\t') as [string, string, string | undefined]
      return { status: status.charAt(0), path: b ?? a, from: b ? a : null }
    })
}
