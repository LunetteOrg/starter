// BriefsFiles: the briefs' templates, every *.md of lntt's agents/ (beside src/ in the package and
// in dist/, the PackageDir), read through the FileSystem.

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import { PackageDir } from '../../ports/package-dir.ts'
import type { Templates } from '../domain/brief.ts'
import { Briefs } from '../ports/briefs.ts'
import { StartFailed } from '../ports/host.ts'

export const BriefsFiles = Layer.effect(Briefs)(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    return Briefs.of({
      templates: Effect.gen(function* () {
        const dir = `${yield* PackageDir}/agents`
        const names = (yield* fs.readDirectory(dir)).filter((name) => name.endsWith('.md'))
        const read: Templates = {}
        for (const name of names) read[name] = yield* fs.readFileString(`${dir}/${name}`)
        return read
      }).pipe(Effect.mapError((error) => new StartFailed({ message: error.message }))),
    })
  }),
)
