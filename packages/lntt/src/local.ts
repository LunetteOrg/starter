// The slot of each worktree: the main checkout is slot 0, every linked worktree gets a stable
// slot from 1, so several worktrees can run the same app at once on ports of their own. Slots live
// in the git common dir, shared by every worktree, and a removed worktree frees its own.
//
// Plain logic: src/local/machine.ts reads git and the slots' file and writes the file back.

// The slots' file, in the git common directory.
export const PORTS = ['lunette', 'ports.json'] as const

// The slots a file holds, from its text: null when it is not a JSON object of numbers.
export function slotsOf(text: string): Record<string, number> | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
  return Object.values(parsed).every((v) => Number.isInteger(v)) ? (parsed as Record<string, number>) : null
}

// The worktrees `git worktree list --porcelain` names.
export function liveWorktrees(porcelain: string): Set<string> {
  return new Set(
    porcelain
      .split('\n')
      .filter((l) => l.startsWith('worktree '))
      .map((l) => l.slice('worktree '.length)),
  )
}

// The slot of the worktree at `here`, from the slots the file kept: those of worktrees gone are
// freed, and a worktree with none takes the lowest free one from 1. `slots` is what the file
// holds next.
export function slotIn(
  known: Record<string, number>,
  live: Set<string>,
  here: string,
): { slot: number; slots: Record<string, number> } {
  const slots = Object.fromEntries(Object.entries(known).filter(([path]) => live.has(path)))
  if (slots[here] === undefined) {
    const taken = new Set(Object.values(slots))
    let slot = 1
    while (taken.has(slot)) slot++
    slots[here] = slot
  }
  return { slot: slots[here] as number, slots }
}
