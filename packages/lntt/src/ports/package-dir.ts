// Where lntt's own package is: agents/ and skills/ beside src/, in the repository and in dist/. A
// reference, as WorkingDir is: `lntt sync` and `lntt guide` read what the package ships there, and
// `lntt review` its templates; a spec gives the folder of a package in memory.

import * as Context from 'effect/Context'

export const PackageDir = Context.Reference<string>('@lntt/lntt/ports/PackageDir', {
  defaultValue: () => decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/\/$/, ''),
})
