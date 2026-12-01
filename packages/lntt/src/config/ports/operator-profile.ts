// Who is talking to the agent, the config area's second port: the operator's profiles, merged
// (../domain/operator.ts says where they are and how they merge). A spec gives
// OperatorProfileMemory (../adapters/memory.ts), the machine OperatorProfileFiles
// (../adapters/operator-files.ts).

import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'
import type { Profile } from '../domain/operator.ts'
import type { ConfigInvalid } from './project-config.ts'

export class OperatorProfile extends Context.Service<
  OperatorProfile,
  {
    // The profile and the files it was read from; the developer's default with none.
    readonly read: Effect.Effect<Profile, ConfigInvalid>
  }
>()('@lntt/lntt/config/OperatorProfile') {}
