// `lntt ci`: the project's CI, on effect/cli
// (docs/adr/lntt-architecture.md#the-cli-and-the-library-are-driving-adapters).

import * as Command from 'effect/cli/Command'
import { local } from './local.ts'

export const ci = Command.make('ci').pipe(
  Command.withDescription("the project's CI on this machine"),
  Command.withSubcommands([local]),
)
