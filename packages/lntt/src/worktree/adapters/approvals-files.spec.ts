import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { MailboxFilesAt } from '../../messages/adapters/files.ts'
import { memoryFileSystem } from '../../testing/file-system.ts'
import { Approvals } from '../ports/approvals.ts'
import { ApprovalsFiles } from './approvals-files.ts'

describe('ApprovalsFiles: the approved issues', () => {
  const DIR = '/repo/.git/lntt-messages'
  const fs = () => memoryFileSystem({ dirs: ['/repo/.git'] })
  const layer = (files: ReturnType<typeof fs>) =>
    ApprovalsFiles.pipe(Layer.provide(MailboxFilesAt(DIR)), Layer.provideMerge(files.layer))

  it.effect('are written whole: no temporary file is left, and a hand-edited CRLF file is read', () => {
    const files = fs()
    return Effect.gen(function* () {
      yield* (yield* Approvals).approve('alpha', [89])
      assert.deepStrictEqual([...files.files.keys()], [`${DIR}/approved-alpha.txt`])
      yield* files.put(`${DIR}/approved-beta.txt`, '5\r\n6\r\n')
      assert.deepStrictEqual([...(yield* (yield* Approvals).approved('beta'))], [5, 6])
    }).pipe(Effect.provide(layer(files)))
  })

  it.effect('a theme that is not a slug is refused', () =>
    Effect.gen(function* () {
      for (const theme of ['../x', 'a/b', 'a.b', 'A', '', 'a-', '-a', 'a--b']) {
        const error = yield* Effect.flip((yield* Approvals).approve(theme, [1]))
        assert.match(error.message, /not a slug/, theme)
      }
    }).pipe(Effect.provide(layer(fs()))),
  )

  it.effect('skip lines that are not issue numbers', () => {
    const files = fs()
    return Effect.gen(function* () {
      yield* files.put(`${DIR}/approved-alpha.txt`, '89\n\n0\n-3\nabc\n111\n')
      assert.deepStrictEqual([...(yield* (yield* Approvals).approved('alpha'))], [89, 111])
    }).pipe(Effect.provide(layer(files)))
  })

  it.effect('are kept per theme, in the shared mailbox directory', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual([...(yield* (yield* Approvals).approved('alpha'))], [])
      yield* (yield* Approvals).approve('alpha', [89, 111])
      yield* (yield* Approvals).approve('alpha', [111, 117])
      yield* (yield* Approvals).approve('beta', [5])
      assert.deepStrictEqual(
        [...(yield* (yield* Approvals).approved('alpha'))].sort((a, b) => a - b),
        [89, 111, 117],
      )
      assert.deepStrictEqual([...(yield* (yield* Approvals).approved('beta'))], [5])
    }).pipe(Effect.provide(layer(fs()))),
  )
})
