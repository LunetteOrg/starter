// The issues a pull request's body closes: the references after a closing keyword, and which of
// them are this repository's.

const CLOSING =
  /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+((?:[\w.-]+\/[\w.-]+)?#\d+|https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+)\b/gi

// The issues a body closes, as written after the keyword (`#12`, `owner/repo#12`, or an
// issue URL, given as `owner/repo#12`), in order and once each. Fenced code, inline code and HTML comments do not count, as on
// GitHub.
export function closingReferences(body: string | null | undefined): string[] {
  const text = (body ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`\n]*`/g, '')
  const refs: string[] = []
  for (const match of text.matchAll(CLOSING)) {
    const url = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)$/i.exec(match[1])
    const ref = url ? `${url[1]}#${url[2]}` : match[1]
    if (!refs.includes(ref)) refs.push(ref)
  }
  return refs
}

// The issue number of a reference in `repo`: `#12`, or `owner/repo#12` with the same
// repo in any case. A reference to another repository is null.
export function issueNumber(ref: string, repo: string): number | null {
  const match = /^(?:([\w.-]+\/[\w.-]+))?#(\d+)$/.exec(ref ?? '')
  if (!match) return null
  if (match[1] !== undefined && match[1].toLowerCase() !== repo.toLowerCase()) return null
  return Number(match[2])
}

// The issues of `repo` that `refs` name, once each, and the references to other repositories.
export function localIssues(repo: string, refs: string[]): { numbers: number[]; elsewhere: string[] } {
  const numbers: number[] = []
  const elsewhere: string[] = []
  for (const ref of refs) {
    const number = issueNumber(ref, repo)
    if (number === null) elsewhere.push(ref)
    else if (!numbers.includes(number)) numbers.push(number)
  }
  return { numbers, elsewhere }
}
