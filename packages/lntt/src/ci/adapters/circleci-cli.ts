// CircleCiCli: the CircleCi port on the circleci CLI's `config process`, which reads the
// configuration from a file: each is written to a temporary folder, gone with the call. The CLI
// runs in the WorkingDir, the repository's root: a version manager's shim resolves per folder.

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import { ChildProcessSpawner } from 'effect/process'
import { run } from '../../platform/process.ts'
import { CIRCLECI_MISSING, processArgs, processedOf, processFailure } from '../domain/circleci.ts'
import { CircleCi } from '../ports/circleci.ts'
import { CiFailed } from '../ports/local-commit.ts'

const failed = (error: unknown) => new CiFailed({ message: error instanceof Error ? error.message : String(error) })

export const CircleCiCli = Layer.effect(CircleCi)(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    return CircleCi.of({
      process: (path, text, parameters) =>
        Effect.gen(function* () {
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: 'lntt-ci-' }).pipe(Effect.mapError(failed))
          const source = `${dir}/source.yml`
          yield* fs.writeFileString(source, text).pipe(Effect.mapError(failed))
          const { out, err, code } = yield* run('circleci', processArgs(source, parameters)).pipe(
            Effect.mapError((error) =>
              error.reason._tag === 'NotFound' ? new CiFailed({ message: CIRCLECI_MISSING }) : failed(error),
            ),
          )
          if (code !== 0) return yield* failed(processFailure(path, err || out))
          return yield* Effect.try({ try: () => processedOf(out), catch: failed })
        }).pipe(Effect.scoped, Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner)),
    })
  }),
)
