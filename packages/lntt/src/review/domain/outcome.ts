// How a command of lntt review that ran ends: nothing left to do, something to act on, the branch at
// its limit of rounds, no round on the branch yet. src/review/cli/outcome.ts gives each its exit code.
export type ReviewOutcome = 'clean' | 'open' | 'limit' | 'no round'
