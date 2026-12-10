// The areas of lntt check, and what a check is told of the project it reads.

export const AREAS = ['agents-md', 'skills', 'plugin', 'workflows', 'decisions', 'tests', 'body'] as const
export type Area = (typeof AREAS)[number]

export function isArea(name: string): name is Area {
  return (AREAS as readonly string[]).includes(name)
}

export interface CheckOptions {
  root: string
  data: Record<string, unknown>
  // Limits a check to what the diff from this ref touches, where that makes sense.
  base?: string
  // The tree the vendored marking of .gitattributes is read from (docs/adr/review-agents.md): `base`
  // when absent, a round's merge base in lntt review; the working tree with neither.
  attrs?: string
  // `tests touched`: false places the lines from the imports alone and runs no test, as
  // lntt review does; by default a level with `coverage` runs it.
  coverage?: boolean
}
