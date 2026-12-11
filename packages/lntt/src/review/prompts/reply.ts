// The prompt that brings the author's answer back to the reviewer of a finding.

import { anchorOf, type FoundFinding } from '../domain/finding.ts'
import type { PromptTemplates } from '../domain/prompt-templates.ts'
import { fill } from './fill.ts'

export function renderReplyPrompt(found: FoundFinding, answer: string, templates: PromptTemplates): string {
  return fill(templates.reply, {
    id: found.id,
    finding: `[${found.severity}] ${anchorOf(found)} — ${found.what} — ${found.action}`,
    answer,
  })
}
