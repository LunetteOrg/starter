// The texts a review's prompts are filled from, shipped in lntt's agents/ (the PromptTexts port reads
// them).

export interface PromptTemplates {
  // The frame of every lens's prompt, and what it adds in development.
  common: string
  beforeProduction: string
  // Each shipped lens's brief, by its name.
  lenses: Record<string, string>
  verify: string
  reply: string
}
