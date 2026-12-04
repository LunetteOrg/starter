// The gate on a coordinator's children (docs/adr/coordinator-mode.md): a child waits for the
// person's go before anything is created, unless the theme's approved list already has it. The
// gate is the project's setting (coordinator.gate), not a sentence in a brief; the proposal is one
// message for the batch, through the mailbox.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { waitForAnswer } from '../../messages/app/ask.ts'
import { Mailbox } from '../../messages/ports/mailbox.ts'
import { type Config, gateOf, isApproval } from '../domain/coordinator.ts'
import type { Start } from '../domain/start.ts'
import { Approvals } from '../ports/approvals.ts'
import { StartFailed } from '../ports/host.ts'

export const passTheGate = Effect.fnUntraced(function* (
  config: Config,
  theme: string,
  jobs: Start[],
  size: string | undefined,
  pollMs: number,
) {
  if (gateOf(config) === 'free') return
  const approvals = yield* Approvals
  const approved = yield* approvals.approved(theme)
  const proposed = jobs.filter((job) => job.issue !== null && !approved.has(job.issue))
  if (proposed.length === 0) return
  const list = proposed.map((job) => `- #${job.issue}: ${job.title} (on ${job.base})`).join('\n')
  const issues = proposed.map((job) => job.issue as number)
  const sent = yield* (yield* Mailbox).send(
    'orchestrator',
    `Coordinator ${theme} proposes to start${size ? ` (size ${size})` : ''}:\n${list}\nAnswer "approve" (or "yes", "ok") alone to start; anything else declines.`,
    { topic: `start-${issues.join('-')}` },
  )
  yield* Console.error(`lntt worktree: ${sent.id} sent to the orchestrator; no child is created until it approves`)
  const reply = yield* waitForAnswer(sent, { intervalMs: pollMs })
  if (!isApproval(reply))
    return yield* new StartFailed({ message: `not approved by the orchestrator: ${reply.trim()}` })
  yield* approvals.approve(theme, issues)
})
