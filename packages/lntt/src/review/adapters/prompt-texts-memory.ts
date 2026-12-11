// The prompt texts in memory: the ones given, or a failure to read them.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { PromptTemplates } from '../domain/prompt-templates.ts'
import { PromptTexts, PromptTextsUnread } from '../ports/prompt-texts.ts'

export const PromptTextsMemory = (templates: PromptTemplates | Error) =>
  Layer.succeed(PromptTexts)(
    PromptTexts.of({
      templates:
        templates instanceof Error
          ? Effect.fail(new PromptTextsUnread({ message: templates.message }))
          : Effect.succeed(templates),
    }),
  )
