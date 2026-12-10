import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { lateWriter } from './late-writer.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const SRC = resolve(HERE, '../src')

let dir: string
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'lntt-stdin-')))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('a command that reads stdin waits for a writer that starts late and reads to its end', () => {
  test('lntt check body -', async () => {
    mkdirSync(join(dir, '.agents'))
    const retrospective = { heading: '🔁 Retro', lines: ['Friction', 'Review cost'] }
    writeFileSync(join(dir, '.agents/config.jsonc'), JSON.stringify({ delivery: { pullRequest: { retrospective } } }))
    const body =
      '<!-- retro:start -->\n- **Friction:** none\n- **Review cost:** 1 round, 0.4M tokens, $0.52\n<!-- retro:end -->'
    const r = await lateWriter(['check', 'body', '-', '--json'], dir, body)
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /"check":"retrospective","status":"PASS"/)
  })
})

describe('no command reads stdin synchronously', () => {
  const sources = (d = SRC): string[] =>
    readdirSync(d, { withFileTypes: true }).flatMap((e) => {
      const p = join(d, e.name)
      if (e.isDirectory()) return sources(p)
      return e.name.endsWith('.ts') ? [p] : []
    })
  // A read of descriptor 0, of /dev/stdin, or of anything named stdin or fd.
  const found = (text: string) =>
    [...text.matchAll(/\b(?:readFileSync|readSync)\(\s*(?:0\b|['"`]\/dev\/stdin['"`]|[^,)]*\b(?:stdin|fd)\b)/g)].map(
      (m) => m.index,
    )

  test('no readFileSync(0 is left in packages/lntt/src', () => {
    const hits = sources().flatMap((f) =>
      found(readFileSync(f, 'utf8')).map((i) => `${relative(dirname(SRC), f)}@${i}`),
    )
    assert.deepEqual(hits, [], 'read stdin with the Stdin port (src/ports/stdin.ts), which waits for end')
  })

  test('the scan sees each form of a synchronous read', () => {
    for (const form of [
      'readFileSync(0, "utf8")',
      'readFileSync( 0)',
      "readFileSync('/dev/stdin', 'utf8')",
      "readFileSync(first === '-' ? stdin.fd : path, 'utf8')",
      'readFileSync(fd, "utf8")',
      'readSync(0, buffer)',
      'fs.readFileSync(process.stdin.fd)',
    ]) {
      assert.equal(found(form).length, 1, form)
    }
    assert.equal(found('readFileSync(path)').length, 0)
  })
})
