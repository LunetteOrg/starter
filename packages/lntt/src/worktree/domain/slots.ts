// The slot of each workspace: the main checkout is slot 0, every other workspace gets a stable
// slot from 1, so several workspaces can run the same app at once on ports of their own
// (./env.ts). A removed workspace frees its slot. Plain rules: where the slots are kept is the
// Workspace adapter's (../adapters/workspace-git.ts).

// The slots a file holds, from its text: null when it is not a JSON object of whole numbers from 1
// (0 is the main checkout's, never kept).
export function slotsOf(text: string): Record<string, number> | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
  return Object.values(parsed).every((v) => Number.isInteger(v) && (v as number) >= 1)
    ? (parsed as Record<string, number>)
    : null
}

// The slot of the workspace at `here`, from the slots kept so far: those of workspaces gone are
// freed, and a workspace with none takes the lowest free one from 1. `slots` is what to keep next.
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
