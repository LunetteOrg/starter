// A reviewer's prompt: the lens's brief in the frame common to every lens.

import { closedSection } from './closed.ts'
import { fill, type PromptValues, phaseSection } from './fill.ts'

// What lntt check found for a lens, before the reviewers: they judge, it counts.
function checksSection(lens: string, values: PromptValues): string {
  const lines = values.checks?.[lens]
  if (lines === undefined) return ''
  return [
    `## What \`lntt check ${lens} --base ${values.base} --json\` found`,
    '',
    'One result per line: `area`, `check`, `status` (PASS, FAIL, NOT RUN, INFO), `path`, `line`, `message`.',
    '',
    '```jsonl',
    lines.trimEnd(),
    '```',
    '',
  ].join('\n')
}

// The lens brief (shipped, or the text of the project's) inside the common frame.
export function renderReviewPrompt(lens: string, values: PromptValues, brief?: string): string {
  const text = brief ?? values.templates.lenses[lens]
  if (text === undefined) throw new Error(`the lens ${lens} has no brief: give it one in delivery.review`)
  return fill(values.templates.common, {
    lens,
    brief: text.trim(),
    phase: phaseSection(values),
    scope: values.scope ?? 'The change',
    range: `${values.base}..${values.head}`,
    files: values.files.map((f) => `- ${f}`).join('\n') || '(none)',
    records: values.records || '(none configured)',
    checks: checksSection(lens, values),
    closed: closedSection(values.closed, values.files),
    diff: values.diff,
  })
}
