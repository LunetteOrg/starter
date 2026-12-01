// The directory a port works in (docs/adr/lntt-architecture.md#ports-in-the-domains-terms): a
// reference, not an argument. Its default is `.`, the process's directory as it is when a call
// reads it: Effect keeps a Reference's default once computed, so the default names no absolute
// path that a process.chdir would leave behind. A part of a program that works elsewhere gets
// another value, for that part alone:
//
//   yield* setUp.pipe(Effect.provideService(WorkingDir, created.path))
//
// An adapter reads it on each call (platform/process.ts starts a process there), so the layers
// stay the same wherever the program works.

import * as Context from 'effect/Context'

export const WorkingDir = Context.Reference<string>('@lntt/lntt/ports/WorkingDir', {
  defaultValue: () => '.',
})
