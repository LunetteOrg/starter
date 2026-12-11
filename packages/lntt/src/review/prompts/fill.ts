// What every prompt is made of: the values a round gives it, its template filled, and the section a
// project in development adds.

import type { Phase } from '../../config/domain/project.ts'
import type { ClosedFinding } from '../domain/ledger.ts'
import type { PromptTemplates } from '../domain/prompt-templates.ts'

export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (whole, key: string) => values[key] ?? whole)
}

export interface PromptValues {
  templates: PromptTemplates
  base: string
  head: string
  files: string[]
  diff: string
  records: string
  scope?: string
  // The JSON lines of `lntt check <area> --base <base>`, by the lens of the same name.
  checks?: Record<string, string>
  // The findings earlier rounds of the branch closed.
  closed?: ClosedFinding[]
  // The project's phase (project.phase): in development the reviewers and the verifiers
  // read what is not a finding before production. Absent: production.
  phase?: Phase
}

// The same section in the frame of every lens and in the verifier's prompt, or nothing.
export function phaseSection(values: PromptValues): string {
  if (values.phase !== 'development') return ''
  return `${values.templates.beforeProduction.trim()}\n\n`
}
