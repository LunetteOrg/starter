// The ledger as files (./ledger-files.ts) in the place the operator, the project or the clone names
// (./ledger-place.ts), found once, on first use.

import * as Digest from 'effect/crypto/Digest'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import { OperatorProfile } from '../../config/ports/operator-profile.ts'
import { ProjectConfig } from '../../config/ports/project-config.ts'
import { Git } from '../../platform/git.ts'
import type { ClosedLedger } from '../domain/ledger.ts'
import { Ledger, LedgerFailed } from '../ports/ledger.ts'
import { branchesIn, ledgerPathIn, statePathIn } from './ledger-files.ts'
import { placeOf } from './ledger-place.ts'

const parent = (path: string) => path.slice(0, path.lastIndexOf('/'))

const asked = <A>(effect: Effect.Effect<A, { readonly message: string }>) =>
  Effect.mapError(effect, ({ message }) => new LedgerFailed({ message }))

// The ledger whose files are under what `place` answers.
export const ledgerIn = Effect.fnUntraced(function* (place: Effect.Effect<string, { readonly message: string }>) {
  const fs = yield* FileSystem.FileSystem
  const dir = yield* Effect.cached(place)
  const saved = (path: (dir: string, branch: string) => string) => (branch: string) =>
    asked(
      Effect.gen(function* () {
        const where = path(yield* dir, branch)
        if (!(yield* fs.exists(where))) return null
        const text = yield* fs.readFileString(where)
        const { mtime } = yield* fs.stat(where)
        return { where, text, updated: Option.getOrElse(mtime, () => new Date(0)) }
      }),
    )
  const save = (path: string, value: unknown) =>
    fs
      .makeDirectory(parent(path), { recursive: true })
      .pipe(Effect.andThen(fs.writeFileString(path, `${JSON.stringify(value, null, 2)}\n`)))
  const remove = (path: (dir: string, branch: string) => string) => (branch: string) =>
    asked(
      Effect.gen(function* () {
        const where = path(yield* dir, branch)
        if (!(yield* fs.exists(where))) return false
        yield* fs.remove(where)
        return true
      }),
    )
  // A folder not there holds no branch; any other failure to read it is the caller's.
  const names = (folder: string) =>
    Effect.flatMap(dir, (at) => fs.readDirectory(`${at}/${folder}`)).pipe(
      Effect.catch((error) =>
        '_tag' in error && error._tag === 'PlatformError' && error.reason._tag === 'NotFound'
          ? Effect.succeed([] as string[])
          : Effect.fail(error),
      ),
    )
  return Ledger.of({
    ready: asked(Effect.asVoid(dir)),
    state: saved(statePathIn),
    closed: saved(ledgerPathIn),
    saveState: (state) => asked(Effect.flatMap(dir, (at) => save(statePathIn(at, state.branch), state))),
    saveClosed: (branch, closed) =>
      asked(Effect.flatMap(dir, (at) => save(ledgerPathIn(at, branch), { branch, closed } satisfies ClosedLedger))),
    removeState: remove(statePathIn),
    removeClosed: remove(ledgerPathIn),
    branches: asked(
      Effect.gen(function* () {
        return branchesIn(yield* names('state'), yield* names('ledger'))
      }),
    ),
  })
})

// The ledger on the machine, the operator's home at `home`.
export const LedgerFs = (home: string) =>
  Layer.effect(Ledger)(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const digest = yield* Digest.Digest
      const git = yield* Git
      const config = yield* ProjectConfig
      const operator = yield* OperatorProfile
      return yield* ledgerIn(
        placeOf(home).pipe(
          Effect.map((placed) => placed.dir),
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
          Effect.provideService(Digest.Digest, digest),
          Effect.provideService(Git, git),
          Effect.provideService(ProjectConfig, config),
          Effect.provideService(OperatorProfile, operator),
        ),
      )
    }),
  )
