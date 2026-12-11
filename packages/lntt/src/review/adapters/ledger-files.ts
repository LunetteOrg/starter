// The files of the ledger: one of each kind per branch, named by the branch, so a review of one
// branch touches nothing of another's and closing a worktree takes nothing with it.
//
//   <place>/state/<branch>.json      <place>/ledger/<branch>.json
//
// The place is found in ./ledger-place.ts. The lock and the progress file of a running round stay in
// the worktree's own git directory: they belong to the process, not to the branch.

// A branch name as a file name: percent-encoded, capitals too, so `feat/1/x` is `feat%2F1%2Fx`
// and `Fix/A` is `%46ix%2F%41`. No two branches share a file, not even on a case-insensitive
// filesystem, and the name can be read back.
export function branchKey(branch: string): string {
  return [...branch].map((c) => (/[A-Z]/.test(c) ? `%${c.charCodeAt(0).toString(16)}` : encodeURIComponent(c))).join('')
}

export function keyBranch(key: string): string | null {
  try {
    return decodeURIComponent(key)
  } catch {
    return null
  }
}

export const statePathIn = (dir: string, branch: string): string => `${dir}/state/${branchKey(branch)}.json`
export const ledgerPathIn = (dir: string, branch: string): string => `${dir}/ledger/${branchKey(branch)}.json`

// The branches that have a state or a ledger in the place, from the names of the files in its
// state/ and ledger/ folders: a file that cannot be read is listed too. A name that is not the key
// of any branch (not percent-encoded, or encoded another way) names no branch and is left alone.
export function branchesIn(stateNames: string[], ledgerNames: string[]): string[] {
  const keys = new Set(
    [...stateNames, ...ledgerNames].filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5)),
  )
  return [...keys].flatMap((key) => {
    const branch = keyBranch(key)
    return branch !== null && branchKey(branch) === key ? [branch] : []
  })
}
