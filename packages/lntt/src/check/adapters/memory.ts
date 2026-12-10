// The check area's ports in memory, for the specs: a project given as texts, the changes from a
// base, pull requests, coverage by test file and the areas' results, each with what it was asked.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { Area } from '../domain/areas.ts'
import type { Touched } from '../domain/diff.ts'
import type { Coverage } from '../domain/touched.ts'
import { memoryTree } from '../domain/tree.ts'
import { Changes } from '../ports/changes.ts'
import { Checks } from '../ports/checks.ts'
import { CheckFailed, ProjectTree } from '../ports/project-tree.ts'
import { PullRequests } from '../ports/pull-requests.ts'
import { TestRunner } from '../ports/test-runner.ts'

// The project's files by their path from the root, whatever root a call names. `unlisted`: why its
// files cannot be listed. `attrs` records the ref each listing read the vendored marking from.
export function ProjectTreeMemory(texts: Record<string, string>, unlisted?: string) {
  const attrs: (string | undefined)[] = []
  const layer = Layer.succeed(ProjectTree)(
    ProjectTree.of({
      list: (_root, from) =>
        Effect.suspend(() => {
          attrs.push(from)
          return unlisted === undefined
            ? Effect.succeed(Object.keys(texts))
            : Effect.fail(new CheckFailed({ message: unlisted }))
        }),
      // As on the machine, a text is there for the files listed and those named besides them alone.
      read: (root, files, also) =>
        Effect.sync(() => {
          const named = new Set([...files, ...also])
          return memoryTree(
            root,
            Object.fromEntries(Object.entries(texts).filter(([file]) => named.has(file))),
            files.filter((file) => file in texts),
          )
        }),
      text: (_root, file) => Effect.sync(() => texts[file] ?? null),
      exists: (_root, file) => Effect.sync(() => file in texts),
    }),
  )
  return { layer, attrs }
}

// `files`: null when the change cannot be told; `lines`: the lines each file gains. `asked` records
// each call with its base and the ref of the vendored marking.
export function ChangesMemory(change: { files?: Touched[] | null; lines?: Map<string, Set<number>> } = {}) {
  const asked: string[] = []
  const layer = Layer.succeed(Changes)(
    Changes.of({
      files: (_root, base, attrs) =>
        Effect.sync(() => {
          asked.push(`files ${base} ${attrs}`)
          return change.files ?? null
        }),
      lines: (_root, base, attrs) =>
        Effect.sync(() => {
          asked.push(`lines ${base} ${attrs}`)
          return change.lines ?? new Map()
        }),
    }),
  )
  return { layer, asked }
}

// The pull requests by number, with their comments; `current` is the current branch's. Any other is
// the failure given. `asked` records the numbers read.
export function PullRequestsMemory(
  pulls: Record<number, { body: string | null; headRefName: string; comments?: { id: number; body: string }[] }> = {},
  current?: number,
) {
  const asked: (number | undefined)[] = []
  const layer = Layer.succeed(PullRequests)(
    PullRequests.of({
      read: (given) =>
        Effect.suspend(() => {
          asked.push(given)
          const number = given ?? current
          const pull = number === undefined ? undefined : pulls[number]
          return number === undefined || pull === undefined
            ? Effect.fail(new CheckFailed({ message: 'gh pr view failed: no pull requests found' }))
            : Effect.succeed({ number, body: pull.body, headRefName: pull.headRefName })
        }),
      comments: (number) => Effect.sync(() => pulls[number]?.comments ?? []),
    }),
  )
  return { layer, asked }
}

// The copy of the project, at /copy.
export const COPY = '/copy'

// What the coverage of each test file says, null for any other. `ran` records the test files run,
// `copies` the copies open now and made in all.
export function TestRunnerMemory(coverage: Record<string, Coverage> = {}) {
  const ran: string[] = []
  const copies = { open: 0, made: 0 }
  const layer = Layer.succeed(TestRunner)(
    TestRunner.of({
      copy: () =>
        Effect.acquireRelease(
          Effect.sync(() => {
            copies.open++
            copies.made++
            return {
              root: COPY,
              coverage: (_level, test) =>
                Effect.sync(() => {
                  ran.push(test)
                  return coverage[test] ?? null
                }),
            }
          }),
          () => Effect.sync(() => void copies.open--),
        ),
    }),
  )
  return { layer, ran, copies }
}

// The results of each area, as JSON lines, read on each call; `asked` records the areas of each.
export function ChecksMemory(results: () => Record<string, string>) {
  const asked: Area[][] = []
  const layer = Layer.succeed(Checks)(
    Checks.of({
      lenses: (areas) =>
        Effect.sync(() => {
          asked.push([...areas])
          const given = results()
          return Object.fromEntries(areas.map((area) => [area, given[area] ?? '']))
        }),
    }),
  )
  return { layer, asked }
}
