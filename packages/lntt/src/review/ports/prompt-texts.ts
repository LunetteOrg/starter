// PromptTexts: the texts a review's prompts are filled from. The adapters: lntt's package
// (../adapters/prompt-texts-package.ts) and texts in memory (../adapters/prompt-texts-memory.ts).

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'
import type { PromptTemplates } from '../domain/prompt-templates.ts'

// A text that cannot be read.
export class PromptTextsUnread extends Data.TaggedError('PromptTextsUnread')<{ message: string }> {}

export class PromptTexts extends Context.Service<
  PromptTexts,
  { readonly templates: Effect.Effect<PromptTemplates, PromptTextsUnread> }
>()('@lntt/lntt/review/PromptTexts') {}
