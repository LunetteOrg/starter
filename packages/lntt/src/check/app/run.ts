// The results of `lntt check`: every area, one area or one of its checks, or what is on lines. The
// configuration is the one found from the WorkingDir; the project's root is where it is, as
// `lntt sync` writes it. It asks only for ports, and for Effect's Path, functions on paths.

import * as Effect from 'effect/Effect'
import * as Path from 'effect/Path'
import { ProjectConfig } from '../../config/ports/project-config.ts'
import { AREAS, type Area, type CheckOptions } from '../domain/areas.ts'
import type { Result } from '../domain/results.ts'
import { runArea } from './area.ts'
import { type BodySource, readBody } from './body.ts'
import { cite } from './cite.ts'
import { projectTree } from './project.ts'

// A command, as ../cli/check.ts parsed it.
export type CheckCommand =
  | { kind: 'all'; base?: string }
  | { kind: 'cite'; anchors: string[] }
  // `files`: the files a check of the decisions takes. `body`: where `body` reads it from.
  | { kind: 'area'; area: Area; check?: string; base?: string; files?: string[]; body?: BodySource }

export const checkResults = Effect.fnUntraced(function* (command: CheckCommand) {
  const path = yield* Path.Path
  const loaded = yield* (yield* ProjectConfig).file
  const root = path.dirname(path.dirname(loaded.path))
  if (command.kind === 'cite') return yield* cite(root, command.anchors)
  const { base } = command
  const options: CheckOptions = { root, data: loaded.data, ...(base === undefined ? {} : { base }) }
  if (command.kind === 'all') {
    const tree = yield* Effect.cached(projectTree(root, [], base))
    const all: Result[] = []
    for (const area of AREAS) all.push(...(yield* runArea(area, {}, options, tree)))
    return all
  }
  const { area, check, files = [] } = command
  const body = command.body === undefined ? undefined : yield* readBody(command.body, loaded.data)
  return yield* runArea(
    area,
    { files, ...(check === undefined ? {} : { check }), ...(body === undefined ? {} : { body }) },
    options,
    projectTree(root, check === 'numbers' ? files : [], base),
  )
})
