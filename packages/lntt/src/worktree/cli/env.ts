// `lntt env`: the environment of the workspace the command runs in, on effect/cli, a driving
// adapter of the worktree area (docs/adr/lntt-architecture.md#the-cli-and-the-library-are-driving-adapters).
// The handler loads its use case (../app/env.ts) and the area's live layers (../live.ts) with
// import() when it runs.
//
//   lntt env [--json] [--query <jq>]
//
// It prints LNTT_SLOT and a PORT_<NAME> for each base port of `local.ports`, one NAME=value line
// each (dotenv), or one JSON object with --json. A failure is labelled `lntt env: <message>`;
// src/main.ts prints it and exits 1.

import * as Console from 'effect/Console'
import * as Context from 'effect/Context'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import type { ProjectConfig } from '../../config/ports/project-config.ts'
import { documentFlags, PendingQuery } from '../../ports/document.ts'
import { dotenv, envDocument } from '../domain/env.ts'
import { type Workspace, WorkspaceFailed } from '../ports/workspace.ts'

// The layers `lntt env` runs on: by default the live ones, loaded when the handler runs; a spec
// gives the memory adapters.
export const EnvLayer = Context.Reference<Layer.Layer<Workspace | ProjectConfig>>('@lntt/lntt/worktree/cli/EnvLayer', {
  defaultValue: () =>
    // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
    Layer.unwrap(Effect.promise(() => import('../live.ts')).pipe(Effect.map((live) => live.EnvLive))),
})

export const env = Command.make('env', documentFlags, ({ json, query }) =>
  Effect.gen(function* () {
    const layer = yield* EnvLayer
    // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
    const { workspaceEnv } = yield* Effect.promise(() => import('../app/env.ts'))
    const vars = yield* workspaceEnv.pipe(
      Effect.provide(layer),
      Effect.mapError((error) => new WorkspaceFailed({ message: `lntt env: ${error.message}` })),
    )
    const document = JSON.stringify(envDocument(vars))
    if (Option.isSome(query)) {
      ;(yield* PendingQuery).query = { input: document, expression: query.value, json, command: 'lntt env' }
    } else yield* Console.log(json ? document : dotenv(vars).trimEnd())
  }),
).pipe(
  Command.withDescription(
    "the workspace's slot and ports, as environment variables: LNTT_SLOT (0 in the main checkout) and PORT_<NAME> = base + 10 x slot for each base port of local.ports, one NAME=value line each",
  ),
)
