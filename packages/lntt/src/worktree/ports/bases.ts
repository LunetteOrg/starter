// Bases: what a new workspace branches from (docs/adr/worktree-tooling.md, one base found one way).
// The adapters are ../adapters/bases-git.ts (BasesGit, on git's refs and GitHub's open candidate)
// and ../adapters/memory.ts (BasesMemory).

import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'
import type { StartFailed } from './host.ts'

// The candidate's rules of the project, null with no candidate configured.
export type CandidateRules = { base: string; prefix: string } | null

export interface ResolvedBase {
  readonly ref: string
  // What the person is told: why this base, or what kept the base from being asked.
  readonly said: string
}

export class Bases extends Context.Service<
  Bases,
  {
    // A base given by name: its remote's copy, else the local branch of that name, else the name.
    readonly given: (name: string) => Effect.Effect<string, StartFailed>
    // The project's base for a new branch or a hotfix.
    readonly project: (rules: CandidateRules, kind: 'new' | 'hotfix') => Effect.Effect<ResolvedBase, StartFailed>
  }
>()('@lntt/lntt/worktree/Bases') {}
