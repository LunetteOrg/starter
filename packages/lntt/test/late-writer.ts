// A pipe on stdin whose writer starts late, for the end-to-end tests of the commands that read
// stdin: a synchronous read of the descriptor finds an empty pipe there (docs/adr/lntt-command.md).

import { spawn } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const BIN = resolve(dirname(fileURLToPath(import.meta.url)), '../bin/lntt.ts')

// How long the writer waits before its first byte: long enough for the reader to be at
// stdin already, so that a synchronous read finds an empty pipe.
const LATE_MS = 700

// No Orca or Herdr variables, nor a git directory, leak from the session running the tests.
export const cleanEnv = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !/^(ORCA_|HERDR_|TERM_PROGRAM|LNTT_|GIT_)/.test(k)),
)

// Runs lntt with a pipe on stdin whose writer starts late, as a child that sleeps and then
// writes does: the input arrives in two pieces, the first after LATE_MS.
export function lateWriter(
  args: string[],
  cwd: string,
  input: string,
  env: NodeJS.ProcessEnv = process.env,
  node: string[] = [],
) {
  return new Promise<{ status: number | null; stdout: string; stderr: string }>((resolvePromise, reject) => {
    const child = spawn(process.execPath, [...node, BIN, ...args], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => {
      stdout += d
    })
    child.stderr.on('data', (d) => {
      stderr += d
    })
    child.on('error', reject)
    child.on('close', (status) => resolvePromise({ status, stdout, stderr }))
    // Cut by bytes: in the middle, or one byte into the first euro sign, so that a character
    // falls across the two pieces.
    const bytes = Buffer.from(input)
    const euro = bytes.indexOf('€')
    const half = euro === -1 ? Math.floor(bytes.length / 2) : euro + 1
    setTimeout(() => {
      child.stdin.write(bytes.subarray(0, half))
      setTimeout(() => child.stdin.end(bytes.subarray(half)), 200)
    }, LATE_MS)
  })
}
