// An issue on one board, as the candidate automation moves it: the board's status field with its
// options, and the option the issue is at.

export interface BoardEntry {
  // The issue's item on the board, and the board.
  item: string
  project: string
  title: string
  // The status field; null when the board has none.
  field: string | null
  options: Array<{ id: string; name: string }>
  // The option the issue is at, when it has a status.
  current: string | undefined
}

// What a move writes: an item's status field set to an option.
export interface StatusMove {
  project: string
  item: string
  field: string
  option: string
}

// The option of `entry` named `status`, in any case.
export const optionNamed = (entry: BoardEntry, status: string) =>
  entry.options.find((option) => option.name.toLowerCase() === status.toLowerCase())
