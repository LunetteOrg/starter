// ApprovalsFiles: a theme's approved children in `approved-<theme>.txt`, next to the mailbox they
// were approved through, one issue a line. No lntt command lets a coordinator add to it; one that
// writes the file itself is outside what the gate can stop (docs/adr/coordinator-mode.md).

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Random from 'effect/Random'
import { Mailbox } from '../../messages/ports/mailbox.ts'
import { approvedIn, THEME } from '../domain/coordinator.ts'
import { Approvals } from '../ports/approvals.ts'
import { StartFailed } from '../ports/host.ts'

const failed = (error: { message: string }) => new StartFailed({ message: error.message })

export const ApprovalsFiles = Layer.effect(Approvals)(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const mailbox = yield* Mailbox
    const file = (theme: string) =>
      THEME.test(theme)
        ? Effect.map(mailbox.root, (root) => ({ root, path: `${root}/approved-${theme}.txt` }))
        : Effect.fail(new StartFailed({ message: `the theme ${theme} is not a slug` }))
    const approved = (theme: string) =>
      Effect.gen(function* () {
        const { path } = yield* file(theme)
        const text = yield* fs.readFileString(path).pipe(Effect.option)
        return text._tag === 'Some' ? approvedIn(text.value) : new Set<number>()
      }).pipe(Effect.mapError(failed))
    return Approvals.of({
      approved,
      // Whole or not at all: a concurrent reader never sees half a list.
      approve: (theme, issues) =>
        Effect.gen(function* () {
          const { root, path } = yield* file(theme)
          yield* fs.makeDirectory(root, { recursive: true })
          const all = new Set([...(yield* approved(theme)), ...issues])
          const scratch = `${path}.${(yield* Random.next).toString(36).slice(2)}.tmp`
          yield* fs
            .writeFileString(scratch, `${[...all].join('\n')}\n`)
            .pipe(
              Effect.andThen(fs.rename(scratch, path)),
              Effect.ensuring(fs.remove(scratch, { force: true }).pipe(Effect.ignore)),
            )
        }).pipe(Effect.mapError(failed)),
    })
  }),
)
