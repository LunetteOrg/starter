// Names on a board, compared as GitHub and a person read them: the same whatever their case.
// Plain, so every part of the board and the areas that read it (ci) share one rule.

export const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
