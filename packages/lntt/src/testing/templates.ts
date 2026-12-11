// lntt's own prompt texts (agents/), for the specs of a review: as the Templates a round fills, and
// as files under a package directory of an in-memory FileSystem, for a command that reads them
// (src/review/adapters/prompt-texts-package.ts). Not published: tsconfig.build.json leaves src/testing/ out.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PromptTemplates } from '../review/domain/prompt-templates.ts'

const AGENTS = fileURLToPath(new URL('../../agents/', import.meta.url))
const read = (...parts: string[]) => readFileSync(join(AGENTS, ...parts), 'utf8')

const LENSES = readdirSync(join(AGENTS, 'review')).filter(
  (name) => name.endsWith('.md') && name !== 'common.md' && name !== 'before-production.md',
)

// Every text of agents/ by its file name: the briefs of a worktree's agent (src/worktree/domain/brief.ts).
export const AGENT_FILES: Record<string, string> = Object.fromEntries(
  readdirSync(AGENTS)
    .filter((name) => name.endsWith('.md'))
    .map((name) => [name, read(name)]),
)

export const TEMPLATES: PromptTemplates = {
  common: read('review', 'common.md'),
  beforeProduction: read('review', 'before-production.md'),
  lenses: Object.fromEntries(LENSES.map((name) => [name.slice(0, -3), read('review', name)])),
  verify: read('verify.md'),
  reply: read('reply.md'),
}

// The prompt texts as files under `pkg`, by absolute path.
export function templateFiles(pkg: string): Record<string, string> {
  return {
    [`${pkg}/agents/review/common.md`]: TEMPLATES.common,
    [`${pkg}/agents/review/before-production.md`]: TEMPLATES.beforeProduction,
    ...Object.fromEntries(
      Object.entries(TEMPLATES.lenses).map(([lens, text]) => [`${pkg}/agents/review/${lens}.md`, text]),
    ),
    [`${pkg}/agents/verify.md`]: TEMPLATES.verify,
    [`${pkg}/agents/reply.md`]: TEMPLATES.reply,
  }
}
