// The Effect an agent reads in repos/effect is the Effect lntt runs: the vendored packages are at
// the version package.json pins, so a bump that does not move the vendored tag fails here
// (docs/adr/effect-in-lntt.md#what-an-agent-reads-about-effect).

import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { assert, describe, it } from 'vitest'

const VENDORED = new URL('../../../repos/effect/packages/', import.meta.url)

function version(manifest: URL): string {
  assert.ok(
    existsSync(manifest),
    `${fileURLToPath(manifest)} is missing: vendor Effect at the pinned tag (docs/process/delivery.md#vendored-repositories)`,
  )
  const { version } = JSON.parse(readFileSync(manifest, 'utf8'))
  assert.typeOf(version, 'string', `${fileURLToPath(manifest)} has no version`)
  return version
}

// The pins are exact versions (4.1.4, not ^4.1.4): a tag is one version.
function pin(dependencies: Record<string, string>, name: string): string {
  const value = dependencies[name] ?? ''
  assert.match(value, /^\d+\.\d+\.\d+$/, `@lntt/lntt pins ${name} at ${value}, not an exact version`)
  return value
}

describe('the vendored Effect', () => {
  it('is the version @lntt/lntt pins for effect and @effect/platform-node-shared', () => {
    const { dependencies } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    assert.strictEqual(version(new URL('effect/package.json', VENDORED)), pin(dependencies, 'effect'))
    assert.strictEqual(
      version(new URL('platform/node-shared/package.json', VENDORED)),
      pin(dependencies, '@effect/platform-node-shared'),
    )
  })
})
