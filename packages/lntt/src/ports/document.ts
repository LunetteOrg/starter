// `--json` and `--query`, the one pair of flags every command printing a document declares, after
// the command (docs/adr/lntt-architecture.md#the-cli-and-the-library-are-driving-adapters), and the
// query a command leaves to run. A jq query can hold the event loop, so it runs once Effect's
// runner has let go of the signals (src/run-command.ts's `after`): the command puts it in
// PendingQuery and src/main.ts runs it (src/query.ts), the command's exit code kept on success.

import * as Context from 'effect/Context'
import * as Flag from 'effect/cli/Flag'

export const documentFlags = {
  json: Flag.Boolean('json').pipe(Flag.withDescription('print the document as JSON'), Flag.withDefault(false)),
  query: Flag.String('query').pipe(
    Flag.withDescription(
      'a jq expression on the document --json prints, its result printed instead: strings raw unless --json too',
    ),
    Flag.optional,
  ),
}

export interface DocumentQuery {
  // The document as --json prints it.
  readonly input: string
  readonly expression: string
  readonly json: boolean
  // `lntt <command>`, for jq's own failures.
  readonly command: string
  // The command's exit code, kept when the query succeeds: 0 when absent.
  readonly code?: number
  // A failure of jq while running, given its exit code: an exit code of the command's own and the line
  // before jq's message, null for jq's failure as it is (`lntt review status` with no round to read).
  readonly onFailure?: (exitCode: number) => { code: number; line: string } | null
}

// Where a command leaves its query: src/main.ts gives each run a box of its own.
export const PendingQuery = Context.Reference<{ query: DocumentQuery | null }>('@lntt/lntt/ports/PendingQuery', {
  defaultValue: () => ({ query: null }),
})
