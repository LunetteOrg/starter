#!/usr/bin/env node
// lntt — a Lunette project's configuration, its agent files and its CI, from the command line.
// Every command is declared on effect/cli in src/main.ts: `lntt --help` lists them, and
// `lntt <command> --help` gives each one's arguments and flags. The package's README describes
// them at length; the exit codes are docs/adr/lntt-command.md#decision's.

import { argv } from 'node:process'
import { finish } from '../src/exit.ts'

// Every command ends through finish: stdout and stderr drain before the process exits, so a
// long document through a pipe arrives whole (src/exit.ts).
// Every command runs on effect/cli, from src/main.ts.
await finish(async () => {
  await (await import('../src/main.ts')).main(argv.slice(2))
})
