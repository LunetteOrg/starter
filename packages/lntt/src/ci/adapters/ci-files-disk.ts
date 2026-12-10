// CiFilesDisk: the CiFiles port on the file system, the workflows through @actions/workflow-parser
// (./workflow-parser.ts).

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import { CiFiles } from '../ports/ci-files.ts'
import { CiFailed } from '../ports/local-commit.ts'
import { parsedWorkflow } from './workflow-parser.ts'

export const CiFilesDisk = Layer.effect(CiFiles)(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    return CiFiles.of({
      read: (path) => fs.readFileString(path).pipe(Effect.orElseSucceed(() => null)),
      list: (dir) => fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => null)),
      workflow: (file, text) =>
        Effect.tryPromise({
          try: () => parsedWorkflow(file, text),
          catch: (error) => new CiFailed({ message: error instanceof Error ? error.message : String(error) }),
        }),
    })
  }),
)
