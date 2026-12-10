// Pieces of the lines the candidate automation prints and of the comments it writes.

// One line: a workflow command ends at the first newline, and `%` starts an escape.
export const workflowLine = (text: string) => text.replaceAll('%', '%25').replace(/\r?\n/g, ' ')

// Issues or pull requests, by their numbers.
export const numberList = (numbers: number[]) => numbers.map((n) => `#${n}`).join(', ') || 'none'

// A commit, as a line or a comment names it.
export const shortSha = (sha: string) => sha.slice(0, 8)
