// The files a check reads, of those the project lists: less those of a nested project (a folder with
// a configuration of its own, a template) and of the stubs of the shared skills (checked by the
// skills area), whose own check they are.

// The files of the listing a check reads, sorted: what is below a nested project or a stub
// folder is left out.
export function keptFiles(listed: string[], stubs: string[]): string[] {
  const nested = [
    ...new Set(
      listed
        .map((f) => /^(.+)\/\.agents\/config\.(?:jsonc|yml)$/.exec(f)?.[1])
        .filter((dir): dir is string => dir !== undefined),
    ),
  ]
  const skip = [...nested, ...stubs]
  return [...new Set(listed)].filter((f) => !skip.some((dir) => f.startsWith(`${dir}/`))).sort()
}
