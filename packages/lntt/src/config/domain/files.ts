// The two formats a Lunette file can take, parsed and validated the same way:
// `<name>.jsonc` or `<name>.yml`, one of the two in a directory. Plain logic, with no file
// system: the caller says which files exist (the adapters in src/config/adapters/ on Effect).

import type { ErrorObject, ValidateFunction } from 'ajv'
import jsonc from 'jsonc-parser'
import { parseDocument } from 'yaml'

export type Format = 'jsonc' | 'yaml'

export interface Located {
  path: string
  format: Format
}

export class ConfigError extends Error {
  override name = 'ConfigError'
}

// No configuration file at all: the one case a command may answer with its defaults.
export class NoConfigError extends ConfigError {
  override name = 'NoConfigError'
}

// The files `<dir>/<name>.jsonc` and `<dir>/<name>.yml`, the paths made with the caller's `join`.
export function candidates(dir: string, name: string, join: (...parts: string[]) => string): Located[] {
  return (
    [
      [`${name}.jsonc`, 'jsonc'],
      [`${name}.yml`, 'yaml'],
    ] as const
  ).map(([file, format]) => ({ path: join(dir, file), format }))
}

// The one of the candidates that exists, given those that do; both at once would be two sources
// of the same values, so it is an error.
export function pick(found: Located[]): Located | undefined {
  if (found.length > 1) {
    throw new ConfigError(`both ${found.map((f) => f.path).join(' and ')} exist; keep one`)
  }
  return found[0]
}

// The directories from `cwd` up to the root, with the caller's `dirname`: where a project's
// `.agents/` is looked for, nearest first.
export function ancestors(cwd: string, dirname: (path: string) => string): string[] {
  const dirs = [cwd]
  for (let dir = cwd; dirname(dir) !== dir; dir = dirname(dir)) dirs.push(dirname(dir))
  return dirs
}

export function parse(text: string, located: Located): unknown {
  if (located.format === 'jsonc') {
    const errors: jsonc.ParseError[] = []
    const data = jsonc.parse(text, errors, { allowTrailingComma: true })
    if (errors.length > 0) {
      const at = errors.map((e) => `${jsonc.printParseErrorCode(e.error)} at offset ${e.offset}`).join(', ')
      throw new ConfigError(`${located.path}: ${at}`)
    }
    return data
  }
  const doc = parseDocument(text)
  if (doc.errors.length > 0) {
    throw new ConfigError(`${located.path}: ${doc.errors.map((e) => e.message).join('; ')}`)
  }
  return doc.toJS()
}

// Keys removed with no replacement: the schema no longer has them, and the error for one
// names it, the release that removed it and what to do, where the generic
// unknown-property error would only name the property (docs/adr/lntt-command.md). An item of an
// array is `*` in the path.
const REMOVED_KEYS: Record<string, Record<string, string>> = {
  '/local': {
    hooks:
      "local.hooks was removed in 0.6.5 (local.hooks.typecheck, and local.hooks.format before it): delete it, the typecheck and the formatting are the pre-commit's",
    apps: 'local.apps was removed in 0.6.5, with lntt local app and the run-local skill that read it: delete it',
    infra: 'local.infra was removed in 0.6.5, with the run-local skill that read it: delete it',
  },
  // Each level of tests.levels.
  '/tests/levels/*': {
    repeat: 'tests.levels[].repeat was removed in 0.6.5, with lntt check tests mutate that read it: delete it',
  },
  // The operator profile (schema/operator.schema.json).
  '/workspace': {
    viewers: 'workspace.viewers was removed in 0.6.5, with lntt viewer that read it: delete it',
    browsers: 'workspace.browsers was removed in 0.6.5, with lntt browser that read it: delete it',
  },
}

export function check(validate: ValidateFunction, data: unknown, path: string): Record<string, unknown> {
  if (validate(data)) return data as Record<string, unknown>
  const lines = (validate.errors ?? []).map((e: ErrorObject) => {
    const extra =
      e.keyword === 'additionalProperties'
        ? ` (${(e.params as { additionalProperty: string }).additionalProperty})`
        : ''
    const removed =
      e.keyword === 'additionalProperties'
        ? REMOVED_KEYS[e.instancePath.replace(/\/\d+(?=\/|$)/g, '/*')]?.[
            (e.params as { additionalProperty: string }).additionalProperty
          ]
        : undefined
    if (removed !== undefined) return `  ${e.instancePath} ${removed}`
    return `  ${e.instancePath || '/'} ${e.message}${extra}`
  })
  throw new ConfigError(`${path} does not match the schema:\n${lines.join('\n')}`)
}
