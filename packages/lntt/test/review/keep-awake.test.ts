import assert from 'node:assert/strict'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { bin, lntt, repo } from './harness.ts'

describe('the machine during a round', () => {
  test('the Mac is kept awake for the length of the round', { skip: process.platform !== 'darwin' }, () => {
    const calls = join(repo, '.caffeinate')
    writeFileSync(join(bin, 'caffeinate'), `#!/bin/sh\necho "$@" >> ${calls}\n`)
    chmodSync(join(bin, 'caffeinate'), 0o755)
    lntt(['--base', 'main'])
    // caffeinate starts on its own: give it a moment to write.
    const until = Date.now() + 3000
    while (!existsSync(calls) && Date.now() < until) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
    assert.match(readFileSync(calls, 'utf8'), /^-i -w \d+$/m)
  })
})
