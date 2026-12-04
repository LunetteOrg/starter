// The briefs an agent is started with, filled from lntt's agents/*.md: a plain issue's, a child's
// of a theme, a coordinator's, and the instructions of one's own `--prompt` adds after them.

import { type Config, gateOf, SIZES, type StartAgent } from './coordinator.ts'
import { fill } from './template.ts'

// The templates of the briefs, by file name in agents/ (brief.md, waiting.md, …).
export type Templates = Record<string, string>

export const template = (templates: Templates, name: string) => {
  const text = templates[name]
  if (text === undefined) throw new Error(`no template ${name} in lntt's agents/`)
  return text
}

// How a child routes every wait through the mailbox: to its coordinator with a theme, to the
// orchestrator otherwise; its issue tags the topic either way.
export function waitingSection(templates: Templates, issue: number, theme?: string): string {
  const to = theme ? `--to coordinator --theme ${theme}` : '--to orchestrator'
  const ask = `pnpm exec lntt ask ${to} --issue ${issue}`
  return fill(template(templates, 'waiting.md'), { ask, issue }).trimEnd()
}

export interface BriefValues {
  issue: number
  title: string
  branch: string
  worktree: string
}

// The brief of a plain issue, from `brief` or the shipped brief.md; a child of a coordinator gets
// childBrief (src/worktree/coordinator.ts).
export function renderBrief(templates: Templates, brief: string | undefined, values: BriefValues): string {
  return fill(brief ?? template(templates, 'brief.md'), {
    theme: '',
    reporting: '',
    workflow: '',
    waiting: waitingSection(templates, values.issue),
    ...values,
  })
}

function describeAgent(agent: StartAgent): string {
  const what = [agent.kind && agent.kind !== 'claude' ? agent.kind : null, agent.model ?? 'default']
    .filter(Boolean)
    .join(' ')
  return agent.effort ? `${what} (effort ${agent.effort})` : what
}

function modelsText(config: Config): string {
  const models = config.coordinator?.models
  if (!models?.coordinator && !models?.children) {
    return 'none is configured (`coordinator.models`): every role runs on its agent’s default. Reviews run on `delivery.review`.'
  }
  const children = SIZES.flatMap((size) => {
    const agent = models?.children?.[size]
    return agent ? [`${size} ${describeAgent(agent)}`] : []
  })
  return [
    `you run on ${describeAgent(models?.coordinator ?? {})}; \`--size\` picks a child’s by the issue’s Size (${children.join(', ') || 'none configured'}).`,
    'Anything that changes a public interface, infrastructure or a shared contract is sized M or larger, whatever its issue says.',
    'Reviews run on `delivery.review`, unchanged.',
  ].join(' ')
}

function gateText(config: Config, issues: { issue: number }[], approved: number[]): string {
  if (gateOf(config) === 'free') return 'start the children as soon as their order allows.'
  const first = issues.map((i) => i.issue).filter((n) => !approved.includes(n))
  return [
    '`pnpm exec lntt worktree start --theme` asks the orchestrator to approve a child before it creates anything, and waits for the answer.',
    approved.length > 0
      ? `Approved to start now: ${approved.map((n) => `#${n}`).join(', ')}.`
      : 'No child is approved yet.',
    first.length > 0 ? `To propose first: ${first.map((n) => `#${n}`).join(', ')}.` : 'Nothing is left to propose.',
  ].join(' ')
}

const orcaCard = (orca: string) =>
  `On Orca, keep the theme’s state on your card: \`${orca} worktree set --worktree current --comment "<state>"\`, and \`--unread\` when you wait for a person. Follow a child with \`${orca} terminal wait --for tui-idle --timeout-ms <n>\` and then \`terminal read\`, never a resend on silence; its card comment is the reliable state.`

export interface CoordinatorValues {
  theme: string
  worktree: string
  branch: string
  issues: { issue: number; title: string }[]
  approved: number[]
  config: Config
  // The orca binary by absolute path; null where the host is not Orca.
  orca: string | null
}

export function coordinatorBrief(templates: Templates, v: CoordinatorValues): string {
  return fill(template(templates, 'coordinator.md'), {
    theme: v.theme,
    worktree: v.worktree,
    branch: v.branch,
    issues: v.issues.map((i) => `  - #${i.issue}: ${i.title}`).join('\n'),
    models: modelsText(v.config),
    gate: gateText(v.config, v.issues, v.approved),
    card: v.orca ? orcaCard(v.orca) : '',
    waiting: fill(template(templates, 'coordinator-waiting.md'), { theme: v.theme }).trimEnd(),
  })
}

export interface ChildValues {
  issue: number
  title: string
  branch: string
  worktree: string
}

// The brief of one issue. With a theme, the child belongs to a coordinator: the context the
// coordinator wrote, how to ask and report, and, on request, the workflow section. Every child
// routes its waits through the mailbox: to the coordinator, else the orchestrator. A theme can have
// no coordinator worktree (the orchestrator starts its children itself, for the theme's context
// and Size): with `coordinator: false` the brief keeps the theme and sends everything to the
// orchestrator.
export function childBrief(
  templates: Templates,
  v: ChildValues,
  options: { theme?: string; coordinator?: boolean; context?: string; workflow?: boolean; orca?: string | null },
  brief = template(templates, 'brief.md'),
): string {
  const coordinated = options.coordinator ?? true
  const role = coordinated ? 'coordinator' : 'orchestrator'
  const card = options.orca
    ? `Keep your card current at each phase: \`${options.orca} worktree set --worktree current --comment "<state>"\`; the ${role} reads it.`
    : ''
  return fill(brief, {
    ...v,
    theme: options.context?.trim() ? `## The theme\n\n${options.context.trim()}` : '',
    reporting: options.theme
      ? fill(template(templates, 'reporting.md'), {
          theme: options.theme,
          issue: v.issue,
          card,
          role,
          to: coordinated ? `--to coordinator --theme ${options.theme}` : '--to orchestrator',
        }).trimEnd()
      : '',
    waiting: waitingSection(templates, v.issue, coordinated ? options.theme : undefined),
    workflow: options.workflow ? template(templates, 'workflow.md').trimEnd() : '',
  })
}

// --prompt: instructions of one's own, after the whole brief.
export function withPrompt(brief: string, prompt: string | undefined): string {
  if (!prompt?.trim()) return brief
  return `${brief.trimEnd()}\n\n## Added at start\n\n${prompt.trim()}\n`
}
