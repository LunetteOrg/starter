// Briefs: the templates of the agents' briefs (lntt's agents/*.md, by file name). The adapters
// are ../adapters/briefs-files.ts (BriefsFiles) and ../adapters/memory.ts (BriefsMemory).

import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'
import type { Templates } from '../domain/brief.ts'
import type { StartFailed } from './host.ts'

export class Briefs extends Context.Service<Briefs, { readonly templates: Effect.Effect<Templates, StartFailed> }>()(
  '@lntt/lntt/worktree/Briefs',
) {}
