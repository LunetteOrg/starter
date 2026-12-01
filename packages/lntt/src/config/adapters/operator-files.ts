// The operator's profiles on the file system: OperatorProfile over Effect's FileSystem and Path,
// and git for the project's profile (../domain/operator.ts says where each one is). The
// operator's home is given, read at the edge (../live.ts); the repository is the one of the
// WorkingDir.

import * as Effect from 'effect/Effect'
import type * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { Git } from '../../platform/git.ts'
import { mainCheckout, OPERATOR_NAME, type Profile, profileOf, readProfile, slugOf } from '../domain/operator.ts'
import { OperatorProfile } from '../ports/operator-profile.ts'
import { ConfigInvalid, plain } from '../ports/project-config.ts'
import { locateIn, readText } from './files.ts'

export const OperatorProfileFiles = (homeDir: string) =>
  Layer.effect(OperatorProfile)(
    Effect.gen(function* () {
      const services = yield* Effect.context<FileSystem.FileSystem | Path.Path | Git>()

      // The project's profile: in the main checkout's .agents/local, else in the home under the
      // origin's <org>/<repo>; none outside a repository.
      const projectProfile = Effect.gen(function* () {
        const git = yield* Git
        const path = yield* Path.Path
        const common = yield* git.commonDir.pipe(Effect.orElseSucceed(() => undefined))
        if (common === undefined) return undefined
        const main = mainCheckout(common)
        const local =
          main === undefined ? undefined : yield* locateIn(path.join(main, '.agents', 'local'), OPERATOR_NAME)
        if (local) return local
        const origin = yield* git.originUrl.pipe(
          Effect.mapError((error) => new ConfigInvalid({ message: error.message })),
        )
        const repo = slugOf(origin)
        return repo ? yield* locateIn(path.join(homeDir, '.agents', 'projects', repo), OPERATOR_NAME) : undefined
      })

      return OperatorProfile.of({
        read: Effect.gen(function* () {
          const path = yield* Path.Path
          const global = yield* locateIn(path.join(homeDir, '.agents'), OPERATOR_NAME)
          const project = yield* projectProfile
          const read: { path: string; profile: Record<string, unknown> }[] = []
          for (const located of [global, project]) {
            if (located === undefined) continue
            const text = yield* readText(located.path)
            read.push({ path: located.path, profile: yield* plain(() => readProfile(text, located)) })
          }
          return profileOf(read) satisfies Profile
        }).pipe(Effect.provideContext(services)),
      })
    }),
  )
