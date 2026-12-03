import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

// `lntt pr block`, the binary in a project whose configuration names the retrospective's labels;
// the block's logic is src/pull-request/domain/retrospective.spec.ts.
const BIN = resolve(dirname(fileURLToPath(import.meta.url)), '../../bin/lntt.ts')

describe('lntt pr block', () => {
  let repo: string

  const lntt = (args: string[]) => spawnSync(process.execPath, [BIN, ...args], { cwd: repo, encoding: 'utf8' })

  beforeEach(() => {
    repo = realpathSync(mkdtempSync(join(tmpdir(), 'lntt-pr-')))
    mkdirSync(join(repo, '.agents'), { recursive: true })
    const retrospective = { heading: '🔁 Retro', lines: ['Friction', 'Review cost'] }
    writeFileSync(join(repo, '.agents/config.jsonc'), JSON.stringify({ delivery: { pullRequest: { retrospective } } }))
  })

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true })
  })

  test('prints the empty block of the configuration', () => {
    const r = lntt(['pr', 'block'])
    assert.equal(r.status, 0, r.stderr)
    assert.equal(
      r.stdout,
      '## 🔁 Retro\n<!-- retro:start -->\n- **Friction:**\n- **Review cost:**\n<!-- retro:end -->\n',
    )
  })

  test('a usage error exits 2', () => {
    assert.equal(lntt(['pr', 'block', 'more']).status, 2)
    assert.equal(lntt(['pr', 'check']).status, 2)
  })
})
