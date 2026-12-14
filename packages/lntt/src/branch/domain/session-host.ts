// Where the session runs: the app around the agent, innermost first, read from the environment
// alone. `lntt branch rename` reads it to find the issue Orca linked to the worktree.
//
// Plain logic.

export type SessionHost = 'orca' | 'wave' | 'herdr' | 'claude-desktop' | 'terminal'

type Env = Record<string, string | undefined>

// The entrypoints Claude Code itself treats as the desktop app (claude 2.1.312).
const DESKTOP_ENTRYPOINTS = new Set(['claude-desktop', 'claude-desktop-3p', 'local-agent'])

const TERM_PROGRAMS: Record<string, SessionHost> = { Orca: 'orca', waveterm: 'wave', herdr: 'herdr' }

// Innermost first (docs/adr/worktree-tooling.md). Claude desktop sets the entrypoint on
// the claude it starts. Herdr runs inside a terminal, never the other way round, and a
// Herdr server started from Orca or Wave hands their variables to every pane. Then
// TERM_PROGRAM, which names the innermost terminal, before the variables that leak inward.
export function detectSessionHost(env: Env): SessionHost {
  if (DESKTOP_ENTRYPOINTS.has(env.CLAUDE_CODE_ENTRYPOINT ?? '')) return 'claude-desktop'
  if (env.HERDR_ENV === '1') return 'herdr'
  const term = TERM_PROGRAMS[env.TERM_PROGRAM ?? '']
  if (term) return term
  if (env.ORCA_WORKTREE_ID) return 'orca'
  if (Object.keys(env).some((k) => k.startsWith('WAVETERM_'))) return 'wave'
  return 'terminal'
}
