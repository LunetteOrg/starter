// `lntt env` end to end: the lntt binary in a temp repository and its linked worktrees, the slots
// kept by git's common directory, the ports of local.ports.

import assert from 'node:assert/strict'
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const BIN = resolve(dirname(fileURLToPath(import.meta.url)), '../../bin/lntt.ts')

let tmp: string
let repo: string

const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()

const lntt = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8' })

// A linked worktree of the repository, on a branch of its own.
const worktree = (name: string) => {
  const path = join(tmp, name)
  git('worktree', 'add', '-q', '-b', name, path)
  return path
}

const config = (text: string) => {
  writeFileSync(join(repo, '.agents/config.jsonc'), text)
  git('add', '.')
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'config')
}

beforeEach(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lntt-env-')))
  repo = join(tmp, 'repo')
  mkdirSync(join(repo, '.agents'), { recursive: true })
  git('init', '-q', '-b', 'main')
  config('{ "local": { "ports": { "web": 3000, "api": 4000 } } }')
})

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true })
})

describe('lntt env', () => {
  test('the main checkout is slot 0, with the base ports', () => {
    const r = lntt(repo, 'env')
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout, 'LNTT_SLOT=0\nPORT_API=4000\nPORT_WEB=3000\n')
  })

  test('each worktree gets a stable slot of its own, kept in the common directory; a removed one frees its slot', () => {
    const a = worktree('a')
    const b = worktree('b')
    assert.equal(lntt(a, 'env').stdout, 'LNTT_SLOT=1\nPORT_API=4010\nPORT_WEB=3010\n')
    assert.equal(lntt(b, 'env').stdout, 'LNTT_SLOT=2\nPORT_API=4020\nPORT_WEB=3020\n')
    assert.equal(lntt(a, 'env').stdout, 'LNTT_SLOT=1\nPORT_API=4010\nPORT_WEB=3010\n', 'stable')
    assert.deepEqual(JSON.parse(readFileSync(join(repo, '.git/lunette/ports.json'), 'utf8')), { [a]: 1, [b]: 2 })
    git('worktree', 'remove', a)
    const c = worktree('c')
    assert.equal(lntt(c, 'env').stdout, 'LNTT_SLOT=1\nPORT_API=4010\nPORT_WEB=3010\n')
    assert.equal(lntt(b, 'env').stdout, 'LNTT_SLOT=2\nPORT_API=4020\nPORT_WEB=3020\n')
  })

  test('worktrees asking at once each get a slot of their own', async () => {
    const paths = ['a', 'b', 'c', 'd'].map(worktree)
    const run = promisify(execFile)
    const outs = await Promise.all(
      paths.map((cwd) => run(process.execPath, [BIN, 'env', '--query', '.LNTT_SLOT'], { cwd })),
    )
    assert.deepEqual(outs.map((o) => Number(o.stdout)).sort(), [1, 2, 3, 4])
  })

  test('--json prints one object; --query runs jq on it', () => {
    const b = worktree('b')
    assert.deepEqual(JSON.parse(lntt(b, 'env', '--json').stdout), { LNTT_SLOT: 1, PORT_API: 4010, PORT_WEB: 3010 })
    const query = lntt(b, 'env', '--query', '.PORT_WEB')
    assert.equal(query.status, 0, query.stderr)
    assert.equal(query.stdout, '3010\n')
    const broken = lntt(b, 'env', '--query', '.[')
    assert.equal(broken.status, 2)
    assert.equal(broken.stdout, '')
  })

  test('a slots file that cannot be read fails with exit 1, saying what to do', () => {
    const a = worktree('a')
    mkdirSync(join(repo, '.git/lunette'), { recursive: true })
    writeFileSync(join(repo, '.git/lunette/ports.json'), 'nope')
    const r = lntt(a, 'env')
    assert.equal(r.status, 1)
    assert.equal(r.stdout, '')
    assert.match(
      r.stderr,
      /^lntt env: .*ports\.json is not a JSON object of slots: remove it, and the slots start again\n$/,
    )
  })

  test('local.ports is validated: a name of lower case letters, digits and _, a port from 1024 to 65535', () => {
    for (const ports of ['{ "Web": 3000 }', '{ "my-web": 3000 }', '{ "web": 80 }', '{ "web": 70000 }']) {
      config(`{ "local": { "ports": ${ports} } }`)
      const validate = lntt(repo, 'validate')
      assert.equal(validate.status, 1, ports)
      const env = lntt(repo, 'env')
      assert.equal(env.status, 1, ports)
      assert.match(env.stderr, /^lntt env: /, ports)
    }
  })
})
