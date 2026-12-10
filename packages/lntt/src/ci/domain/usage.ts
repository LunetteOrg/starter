// What the arguments of `lntt ci` ask for and the project does not have.

import * as Data from 'effect/Data'

// Arguments that do not hold, found once the configuration or the event is read: a usage error.
export class CiUsage extends Data.TaggedError('CiUsage')<{ message: string }> {}
