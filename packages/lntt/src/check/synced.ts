// What `lntt sync` writes, read by lntt check's areas: the sync area's reads (src/sync/app/read.ts)
// on its adapters over the FileSystem and Path lntt check already holds, until check takes the
// shape of docs/adr/lntt-architecture.md (#368). What they cannot read is lntt check's failure,
// said as it was before the move.

import * as Effect from 'effect/Effect'
import { SyncFiles } from '../sync/live.ts'
import type { SyncFailed } from '../sync/ports/shipped.ts'
import { CheckFailed } from './areas.ts'

export const synced = <A, R>(read: Effect.Effect<A, SyncFailed, R>) =>
  read.pipe(
    Effect.provide(SyncFiles),
    Effect.mapError((error) => new CheckFailed({ message: error.message.replace(/^error: /, '') })),
  )
