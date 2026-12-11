// Which branches' rounds lntt review status --prune drops: those of branches that are gone.

export interface BranchRefs {
  // Local branches, each with whether its upstream is gone (`[gone]` after fetch --prune).
  local: Map<string, boolean>
  // Branches that exist as a remote-tracking ref of any remote.
  remote: Set<string>
  // Branches checked out in a worktree of the clone.
  checkedOut: Set<string>
}

// Why the state of a branch can go, or null when it stays. A branch checked out in a
// worktree stays: a round may be running there. GitHub deletes the head branch on merge
// while the local branch stays, so a local branch whose upstream is gone goes too.
export function pruneReason(branch: string, refs: BranchRefs): string | null {
  if (refs.checkedOut.has(branch)) return null
  if (refs.local.get(branch) === true) return 'its upstream is gone'
  if (refs.local.has(branch) || refs.remote.has(branch)) return null
  return 'no branch of that name is left'
}
