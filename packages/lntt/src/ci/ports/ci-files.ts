// The CiFiles port: the provider's own files in the repository.

import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'
import type { CiFailed } from '../domain/errors.ts'
import type { Workflow } from '../domain/github.ts'

export class CiFiles extends Context.Service<
  CiFiles,
  {
    // A file's text, null when there is none.
    readonly read: (path: string) => Effect.Effect<string | null>
    // A directory's entries, null when there is none.
    readonly list: (dir: string) => Effect.Effect<string[] | null>
    // A GitHub Actions workflow parsed and validated; `file` names it in an error.
    readonly workflow: (file: string, text: string) => Effect.Effect<Workflow, CiFailed>
  }
>()('@lntt/lntt/ci/CiFiles') {}
