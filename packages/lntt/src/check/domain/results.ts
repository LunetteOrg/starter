// What `lntt check` says: every check says PASS, FAIL or NOT RUN with its reason; INFO is what a
// check prints without passing or failing (the diff inventory, the figures of a record). The text
// and JSON reports of the results, which lntt check and lntt review share.

export type Status = 'PASS' | 'FAIL' | 'NOT RUN' | 'INFO'

export interface Result {
  area: string
  check: string
  status: Status
  path: string | null
  line: number | null
  message: string
}

const ORDER: Status[] = ['FAIL', 'NOT RUN', 'INFO', 'PASS']

// One line per result, the ones that need someone first, then the counts.
export function formatText(results: Result[]): string {
  const sorted = [...results].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status))
  const lines = sorted.map((r) => {
    const where = r.path === null ? '' : `  ${r.path}${r.line === null ? '' : `:${r.line}`}`
    return `${r.status.padEnd(9)}${r.area}/${r.check}${where} — ${r.message}`
  })
  const count = (s: Status) => results.filter((r) => r.status === s).length
  lines.push(`lntt check: ${count('PASS')} PASS, ${count('FAIL')} FAIL, ${count('NOT RUN')} NOT RUN`)
  return `${lines.join('\n')}\n`
}

export function formatJson(results: Result[]): string {
  return results.map((r) => `${JSON.stringify(r)}\n`).join('')
}

export function failed(results: Result[]): boolean {
  return results.some((r) => r.status === 'FAIL')
}
