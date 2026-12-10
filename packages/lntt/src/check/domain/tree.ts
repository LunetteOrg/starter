// The project as `lntt check` reads it: its files and their text, read once (the ProjectTree port),
// so the checks of the decision logs and of the tests are plain functions over what was read. A spec
// builds one from a record with memoryTree.

// A file larger than this is not read: its size is known, its text is not. Far past any file a
// check reads as text (in this repository the largest is a lockfile of a few hundred KB).
export const READ_LIMIT = 16 * 1024 * 1024

// What no check reads as text: images, fonts, archives, media, compiled code. Their size is
// known, their text is not.
export const BINARY =
  /\.(?:png|jpe?g|gif|webp|avif|ico|bmp|tiff?|psd|pdf|zip|gz|tgz|bz2|xz|7z|jar|class|wasm|node|so|dylib|dll|exe|bin|woff2?|ttf|otf|eot|mp[34]|mov|webm|wav|ogg|sqlite|db)$/i

export interface Tree {
  // The project's root, absolute.
  readonly root: string
  // The files a check reads, relative to the root: tracked or new and not ignored.
  readonly files: string[]
  // A file's text, null when it is no file, a binary file, or one too large to read.
  text(path: string): string | null
  // A file, read or not.
  isFile(path: string): boolean
  // Its size in bytes, 0 when it is no file.
  size(path: string): number
}

export interface Entry {
  text: string | null
  size: number
}

// A tree from what is known of each file, keyed by its path relative to the root; `files` is the
// project's list, the paths read besides it (a file a command names) are only in `entries`.
export function treeOf(root: string, files: string[], entries: Map<string, Entry>): Tree {
  return {
    root,
    files,
    text: (path) => entries.get(normal(path))?.text ?? null,
    isFile: (path) => entries.has(normal(path)),
    size: (path) => entries.get(normal(path))?.size ?? 0,
  }
}

// A record of texts as a tree: what a spec gives.
export function memoryTree(root: string, texts: Record<string, string>, files = Object.keys(texts).sort()): Tree {
  const entries = new Map(
    Object.entries(texts).map(([path, text]) => [path, { text, size: new TextEncoder().encode(text).length }]),
  )
  return treeOf(root, files, entries)
}

// A path as the tree names it.
export const normal = (path: string) => path.replace(/^\.\//, '')
