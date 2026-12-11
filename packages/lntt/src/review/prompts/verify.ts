// A verifier's prompt: one finding, to refute.

import { anchorOf, type FoundFinding } from '../domain/finding.ts'
import { closedForVerifier } from './closed.ts'
import { fill, type PromptValues, phaseSection } from './fill.ts'

function citedLine(found: FoundFinding): string {
  if (typeof found.cited !== 'string') return ''
  return `What that line reads on the head:\n\n\`\`\`\n${found.cited}\n\`\`\`\n`
}

export function renderVerifyPrompt(found: FoundFinding, values: PromptValues): string {
  return fill(values.templates.verify, {
    severity: found.severity,
    anchor: anchorOf(found),
    cited: citedLine(found),
    closed: closedForVerifier(found, values.closed),
    phase: phaseSection(values),
    what: found.what,
    action: found.action,
    range: `${values.base}..${values.head}`,
    diff: values.diff,
  })
}
