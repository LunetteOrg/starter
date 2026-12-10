// The areas of `lntt check` that read back what `lntt sync` writes: the managed block of AGENTS.md,
// the stubs of the shared skills, the plugin's settings and the workflow lines. ../app/synced.ts
// reads them through sync's use cases.

import { AUTOMATED_MARKER, type SyncedLine, WORKFLOWS } from '../../sync/domain/automated.ts'
import { HOOK_LABELS, INVALID, SETTINGS, type SettingsEntry } from '../../sync/domain/claude-settings.ts'
import type { InstalledSkill } from '../../sync/domain/skills.ts'
import type { Result, Status } from './results.ts'

export function agentsMdResults(ok: boolean): Result[] {
  return [
    {
      area: 'agents-md',
      check: 'block',
      status: ok ? 'PASS' : 'FAIL',
      path: 'AGENTS.md',
      line: null,
      message: ok
        ? 'the managed block matches its source'
        : 'the managed block is missing or edited; run pnpm exec lntt sync (edit agents/block.md of @lntt/lntt, not the block)',
    },
  ]
}

export function skillsResults(installed: InstalledSkill[]): Result[] {
  const off = installed.filter((s) => s.state !== 'ok')
  if (off.length === 0) {
    return [
      {
        area: 'skills',
        check: 'installed',
        status: 'PASS',
        path: null,
        line: null,
        message: 'every shared skill has its stub in .agents/skills/ and .claude/skills/',
      },
    ]
  }
  return off.map((s) => ({
    area: 'skills',
    check: 'installed',
    status: 'FAIL',
    path: s.path,
    line: null,
    message: {
      missing: 'not installed; run pnpm exec lntt sync',
      edited:
        'differs from the stub lntt sync writes; run pnpm exec lntt sync (an installed skill is never edited: change it in @lntt/lntt)',
      unknown: 'a stub of a skill @lntt/lntt does not have; run pnpm exec lntt sync',
      clash: "a skill of the project's own with the name of a shared skill; rename it, then run pnpm exec lntt sync",
    }[s.state as 'missing' | 'edited' | 'unknown' | 'clash'],
  }))
}

// The entries of .claude/settings.json that lntt sync writes: the Lunette plugin from the
// package's directory marketplace, and the hook that installs the dependencies.
export function pluginResults(entries: SettingsEntry[]): Result[] {
  const off = entries.filter((e) => e.state !== 'ok')
  const result = (status: Status, message: string): Result => ({
    area: 'plugin',
    check: 'settings',
    status,
    path: SETTINGS,
    line: null,
    message,
  })
  if (off.length === 0) {
    return [result('PASS', 'the Lunette plugin loads from node_modules/@lntt/lntt, and the install hook is in place')]
  }
  return off.map((e) =>
    result(
      'FAIL',
      {
        missing: `${e.key} is missing; run pnpm exec lntt sync`,
        elsewhere: `${e.key} points elsewhere than the marketplace @lntt/lntt ships; run pnpm exec lntt sync`,
        off: `${e.key} is not enabled; run pnpm exec lntt sync`,
        edited: `${e.key}: the ${HOOK_LABELS[e.key]} hook differs from the one lntt sync writes; run pnpm exec lntt sync`,
        invalid: INVALID,
      }[e.state as 'missing' | 'elsewhere' | 'off' | 'edited' | 'invalid'],
    ),
  )
}

// The workflow lines lntt sync writes, which hold delivery.automated.
export function workflowsResults(lines: SyncedLine[]): Result[] {
  const result = (status: Status, path: string | null, line: number | null, message: string): Result => ({
    area: 'workflows',
    check: 'automated',
    status,
    path,
    line,
    message,
  })
  if (lines.length === 0) {
    return [result('NOT RUN', null, null, `no line of ${WORKFLOWS} ends with ${AUTOMATED_MARKER}`)]
  }
  return lines.map(({ path, line, inStep }) =>
    inStep
      ? result('PASS', path, line, 'the line holds delivery.automated as lntt sync writes it')
      : result('FAIL', path, line, 'the line differs from delivery.automated; run pnpm exec lntt sync'),
  )
}
