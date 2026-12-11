// `lntt ci`: the project's CI, on effect/cli
// (docs/adr/lntt-architecture.md#the-cli-and-the-library-are-driving-adapters).

import * as Command from 'effect/cli/Command'
import { candidate } from './candidate.ts'
import { local } from './local.ts'
import { proved } from './proved.ts'

export const ci = Command.make('ci').pipe(
  Command.withDescription("the project's CI on this machine, and the candidate's automation"),
  Command.withSubcommands([local, candidate, proved]),
)
