// RetroThreadMemory: the RetroThread port in memory, for the specs. It starts from the open pull
// requests and the comments of each, and records what it was asked and each write; a comment adds
// one and an update rewrites one, unless `lost` drops the write (another append won the race).
// `read` replaces how the comments of a pull request read, and `wrote` runs after each write, for
// a race of another shape.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { RetroThread, type ThreadComment } from '../ports/retro-thread.ts'

export interface ThreadWrite {
  // `comment o/r #80` or `update o/r 7`.
  readonly what: string
  readonly body: string
}

export interface ThreadWorld {
  repository?: string
  open?: ReadonlyArray<{ number: number; headRefName: string }>
  comments?: Record<number, ThreadComment[]>
  lost?: number
  read?: (number: number) => ThreadComment[]
  wrote?: (write: ThreadWrite) => void
}

export function RetroThreadMemory(world: ThreadWorld = {}) {
  const comments = world.comments ?? {}
  const writes: ThreadWrite[] = []
  const asked: string[] = []
  let drop = world.lost ?? 0
  // Whether the write is dropped.
  const record = (write: ThreadWrite) => {
    writes.push(write)
    world.wrote?.(write)
    return drop-- > 0
  }
  const layer = Layer.succeed(RetroThread)(
    RetroThread.of({
      repository: Effect.succeed(world.repository ?? 'me/mine'),
      openPullRequests: ({ repo, base, prefix }) =>
        Effect.sync(() => {
          asked.push(`open ${repo} ${base} ${prefix}`)
          return world.open ?? []
        }),
      comments: ({ number }) => Effect.sync(() => structuredClone(world.read?.(number) ?? comments[number] ?? [])),
      comment: ({ repo, number, body }) =>
        Effect.sync(() => {
          if (record({ what: `comment ${repo} #${number}`, body })) return
          const all = comments[number] ?? []
          comments[number] = [...all, { id: 100 + all.length, body }]
        }),
      update: ({ repo, id, body }) =>
        Effect.sync(() => {
          if (record({ what: `update ${repo} ${id}`, body })) return
          for (const all of Object.values(comments)) for (const c of all) if (c.id === id) c.body = body
        }),
    }),
  )
  return { layer, writes, asked }
}
