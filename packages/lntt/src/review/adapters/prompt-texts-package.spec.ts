import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { PackageDir } from '../../ports/package-dir.ts'
import { memoryFileSystem } from '../../testing/file-system.ts'
import { TEMPLATES, templateFiles } from '../../testing/templates.ts'
import { PromptTexts, PromptTextsUnread } from '../ports/prompt-texts.ts'
import { PromptTextsPackage } from './prompt-texts-package.ts'

const over = (files: Record<string, string>) => {
  const fs = memoryFileSystem({ dirs: ['/pkg/agents/review'] })
  for (const [path, text] of Object.entries(files)) fs.files.set(path, { text, mtime: 0 })
  return PromptTextsPackage.pipe(Layer.provide(Layer.mergeAll(fs.layer, Path.layer, Layer.succeed(PackageDir)('/pkg'))))
}

describe('the prompt texts of the package', () => {
  it.effect("the frame, what development adds, each lens's brief by its name, the verifier's and the reply's", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* (yield* PromptTexts).templates, TEMPLATES)
    }).pipe(Effect.provide(over(templateFiles('/pkg')))),
  )

  it.effect('a text that is not there is the failure to read it', () =>
    Effect.gen(function* () {
      const files = templateFiles('/pkg')
      delete files['/pkg/agents/reply.md']
      const read = Effect.flatMap(PromptTexts, ({ templates }) => templates)
      const error = yield* Effect.flip(read.pipe(Effect.provide(over(files))))
      assert.instanceOf(error, PromptTextsUnread)
      assert.match(error.message, /reply\.md/)
    }),
  )
})
