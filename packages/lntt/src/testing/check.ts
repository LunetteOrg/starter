// What the specs of `lntt check` share: the projects of test/fixtures/tests with the scope its
// rules look at, and a project in memory for its use cases and its command, on the memory adapters
// of every port they ask for. Not published: tsconfig.build.json leaves src/testing/ out.

import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { ChangesMemory, ProjectTreeMemory, PullRequestsMemory, TestRunnerMemory } from '../check/adapters/memory.ts'
import type { Result } from '../check/domain/results.ts'
import { scopeOf } from '../check/domain/scope.ts'
import { memoryTree } from '../check/domain/tree.ts'
import { type ConfigWorld, ProjectConfigMemory } from '../config/adapters/memory.ts'
import { StdinMemory } from '../platform/stdin.ts'
import { WorkingDir } from '../ports/working-dir.ts'
import { ProjectFilesMemory, ShippedMemory } from '../sync/adapters/memory.ts'
import { fixture } from './fixtures.ts'
import { BLOCK_SOURCE, PACKAGE, PACKAGE_FILES, SKILLS, SYNCED } from './package.ts'

const ROOT = '/repo'

// A fixture of test/fixtures/tests: its texts, less its configuration, and its configuration's data.
export function project(name: string): { texts: Record<string, string>; data: Record<string, unknown> } {
  const { '.agents/config.jsonc': config, ...texts } = fixture(`tests/${name}`)
  return { texts, data: JSON.parse(config as string) }
}

// Every line of each file added, as for a file the diff adds whole.
export const whole = (texts: Record<string, string>, files: string[]) =>
  new Map(files.map((f) => [f, new Set((texts[f] as string).split('\n').map((_, i) => i + 1))]))

export const scope = (
  texts: Record<string, string>,
  data: Record<string, unknown>,
  added: Map<string, Set<number>> | null = null,
) => scopeOf(data, memoryTree(ROOT, texts), added)

// Where a check of the tests fails, sorted.
export const testFails = (list: Result[], check: string) =>
  list
    .filter((r) => r.check === check && r.status === 'FAIL')
    .map((r) => `${r.path}:${r.line}`)
    .sort()

export interface CheckWorld {
  // The project's files, by their path from its root; what lntt sync writes is there unless a text
  // says otherwise.
  texts?: Record<string, string>
  config?: Partial<ConfigWorld>
  // Why the project's files cannot be listed.
  unlisted?: string
  changes?: Parameters<typeof ChangesMemory>[0]
  pulls?: Parameters<typeof PullRequestsMemory>[0]
  // The current branch's pull request.
  current?: number
  coverage?: Parameters<typeof TestRunnerMemory>[0]
  // What stdin holds, or why it cannot be read.
  stdin?: string | { unread: string }
  // The shared skills, as the package holds them unless given.
  skills?: Parameters<typeof ShippedMemory>[0]['skills']
}

const SHIPPED = Object.fromEntries(
  SKILLS.map((name) => [
    name,
    {
      folder: `${PACKAGE}/skills/${name}`,
      text: PACKAGE_FILES[`${PACKAGE}/skills/${name}/SKILL.md`] as string,
    },
  ]),
)

// The project at /repo, the WorkingDir its root: the layers of every port lntt check asks for, and
// what each was asked.
export function checkWorld(world: CheckWorld = {}) {
  const texts = { ...SYNCED, ...world.texts }
  const tree = ProjectTreeMemory(texts, world.unlisted)
  const changes = ChangesMemory(world.changes)
  const pulls = PullRequestsMemory(world.pulls, world.current)
  const runner = TestRunnerMemory(world.coverage)
  const stdin =
    typeof world.stdin === 'object' ? StdinMemory(null, world.stdin.unread) : StdinMemory(world.stdin ?? null)
  const layer = Layer.mergeAll(
    Path.layer,
    tree.layer,
    changes.layer,
    pulls.layer,
    runner.layer,
    stdin,
    ProjectConfigMemory({ data: {}, path: `${ROOT}/.agents/config.jsonc`, ...world.config }).layer,
    ShippedMemory({ skills: world.skills ?? SHIPPED, agentsBlock: BLOCK_SOURCE }),
    ProjectFilesMemory(new Map(Object.entries(texts))),
    Layer.succeed(WorkingDir)(ROOT),
  )
  return { layer, attrs: tree.attrs, changes: changes.asked, pulls: pulls.asked, runner }
}
