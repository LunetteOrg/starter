import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach } from 'node:test'
import { fileURLToPath } from 'node:url'
import { branchKey } from '../../src/review/adapters/ledger-files.ts'

export const BIN = resolve(dirname(fileURLToPath(import.meta.url)), '../../bin/lntt.ts')

// A claude that answers by the kind of prompt it reads on stdin: a review, a check, an
// answer to the author. Each answer comes from an environment variable, and every call
// is logged with its arguments.
export const FAKE_CLAUDE = `#!/usr/bin/env node
const fs = require('node:fs')
let prompt = ''
process.stdin.on('data', (d) => (prompt += d)).on('end', () => {
  const args = process.argv.slice(2)
  const resume = args.indexOf('--resume')
  const session = resume >= 0 ? args[resume + 1] : 'sess-' + Math.random().toString(36).slice(2, 8)
  const kind = prompt.startsWith('You are reviewing') ? 'REVIEW' : prompt.startsWith('You are checking') ? 'VERIFY' : 'REPLY'
  fs.appendFileSync(process.env.FAKE_LOG, kind + ' ' + args.join(' ') + '\\n')
  if (process.env.FAKE_PROMPTS) fs.appendFileSync(process.env.FAKE_PROMPTS, prompt + '\\n=====\\n')
  const model = args[args.indexOf('--model') + 1]
  // A test that needs another agent to be running first, or the rounds to overlap,
  // holds the answer: until a file has content, or for a fixed time.
  const holdUntil = Date.now() + 15000
  while (process.env['FAKE_WAIT_FILE_' + model] && Date.now() < holdUntil) {
    try { if (fs.readFileSync(process.env['FAKE_WAIT_FILE_' + model], 'utf8').trim()) break } catch {}
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
  }
  if (process.env.FAKE_DELAY_MS) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.FAKE_DELAY_MS))
  if (process.env.FAKE_ENVLOG) fs.appendFileSync(process.env.FAKE_ENVLOG, (process.env.ORCA_AGENT_HOOK_PORT ? 'orca-hook-env' : 'clean') + '\\n')
  if (process.env.FAKE_DIRTY) fs.writeFileSync('a.ts', 'changed during the round\\n')
  if (process.env['FAKE_LOG_TERM_' + model]) {
    process.on('SIGTERM', () => { fs.appendFileSync(process.env.FAKE_PIDS, 'TERM\\n'); process.exit(0) })
    fs.appendFileSync(process.env.FAKE_PIDS, 'started\\n')
    setInterval(() => {}, 1000)
    return
  }
  // A leader that exits on SIGTERM and leaves a child of its group that ignores it.
  if (process.env['FAKE_ORPHAN_' + model]) {
    require('node:child_process').spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); require('node:fs').appendFileSync(process.env.FAKE_CHILD_PIDS, String(process.pid)); setTimeout(() => {}, 60000)"], { stdio: 'ignore' })
    const childUntil = Date.now() + 5000
    while (Date.now() < childUntil) {
      try { if (fs.readFileSync(process.env.FAKE_CHILD_PIDS, 'utf8').trim()) break } catch {}
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
    }
    process.on('SIGTERM', () => process.exit(0))
    fs.appendFileSync(process.env.FAKE_PIDS, 'leader\\n')
    setInterval(() => {}, 1000)
    return
  }
  if (process.env['FAKE_IGNORE_TERM_' + model]) {
    process.on('SIGTERM', () => {})
    fs.appendFileSync(process.env.FAKE_PIDS, process.pid + '\\n')
    setInterval(() => {}, 1000)
    return
  }
  if (process.env['FAKE_SLEEP_' + model]) { setTimeout(() => {}, 600000); return }
  if (process.env['FAKE_FAIL_' + kind] || process.env['FAKE_FAIL_' + kind + '_' + model]) { process.stderr.write('boom\\n'); process.exit(1) }
  const result = (process.env['FAKE_' + kind + '_' + model] || process.env['FAKE_' + kind] || 'no findings').replace(/\\\\n/g, '\\n')
  process.stdout.write(JSON.stringify({ result, session_id: session, is_error: false, total_cost_usd: 0.01, usage: { input_tokens: 1000, output_tokens: 500 } }))
})
`

export let repo: string
export let bin: string
export let log: string

// Runs the rest of a test in another repository, with its own PATH and log when given.
export function moveTo(place: { repo?: string; bin?: string; log?: string }): void {
  repo = place.repo ?? repo
  bin = place.bin ?? bin
  log = place.log ?? log
}

// A lock nobody has touched for a while: its holder, if it is gone, is no longer given the doubt.
export function ageLock(path: string): void {
  const old = new Date(Date.now() - 120_000)
  utimesSync(path, old, old)
}

export function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
}

export function lntt(args: string[], env: Record<string, string> = {}, at: string = repo) {
  const r = spawnSync(process.execPath, [BIN, 'review', ...args], {
    cwd: at,
    encoding: 'utf8',
    // A run that hangs fails its test instead of blocking the suite.
    timeout: 20_000,
    killSignal: 'SIGKILL',
    env: {
      HOME: repo,
      PATH: [bin, dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
      FAKE_LOG: log,
      ...env,
    },
  })
  return { code: r.status, out: r.stdout, err: r.stderr }
}

export const CONFIG = JSON.stringify({
  delivery: {
    review: {
      reviewers: {
        decisions: { with: [] },
        tests: { with: [] },
        code: { with: [{ kind: 'claude', model: 'sonnet' }] },
      },
      verify: { with: [{ kind: 'claude', model: 'opus' }] },
    },
  },
})

beforeEach(() => {
  repo = realpathSync(mkdtempSync(join(tmpdir(), 'lntt-review-')))
  bin = join(repo, '.fakebin')
  log = join(repo, '.fakelog')
  mkdirSync(bin)
  writeFileSync(join(bin, 'claude'), FAKE_CLAUDE)
  chmodSync(join(bin, 'claude'), 0o755)
  writeFileSync(log, '')
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 't@t')
  git('config', 'user.name', 't')
  writeFileSync(join(repo, '.gitignore'), '.fakebin\n.fakelog\n.orca/\n.orca-events\n.envlog\n.pids\n.caffeinate\n')
  mkdirSync(join(repo, '.agents'))
  writeFileSync(join(repo, '.agents/config.jsonc'), CONFIG)
  writeFileSync(join(repo, 'a.ts'), 'export const a = 1\n')
  git('add', '-A')
  git('commit', '-qm', 'base')
  git('switch', '-qc', 'feat/1/x')
  writeFileSync(join(repo, 'a.ts'), 'export const a = 2\n')
  git('commit', '-qam', 'change')
})

afterEach(() => {
  // A hook script lntt started in the background may still be writing: retry the removal.
  rmSync(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

// Where lntt review keeps a branch's state and ledger: one file each, named by the branch
// (percent-encoded), in the clone's common git directory unless a place is configured.
export const storeDir = (...names: string[]) => join(repo, '.git/lntt-review', ...names)
export const stateFile = (branch = 'feat/1/x', dir = storeDir()) => join(dir, 'state', `${branchKey(branch)}.json`)
export const ledgerFile = (branch = 'feat/1/x', dir = storeDir()) => join(dir, 'ledger', `${branchKey(branch)}.json`)
export const put = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

export const state = (branch = 'feat/1/x') => JSON.parse(readFileSync(stateFile(branch), 'utf8'))

// The last round as an agent reads it: through the command, never from the state's file.
export const reading = () => JSON.parse(lntt(['status', '--json']).out).state

// What the fake claude answers for one confirmed blocker.
export const blocker = { FAKE_REVIEW: '- [blocker] a.ts:1 — wrong — fix', FAKE_VERIFY: 'confirmed\\na.ts:1 shows it' }

export const commit = (value: number) => {
  writeFileSync(join(repo, 'a.ts'), `export const a = ${value}\n`)
  git('commit', '-qam', `a = ${value}`)
}

export const withMaxRounds = (n: number) => {
  const config = JSON.parse(CONFIG)
  config.delivery.review.maxRounds = n
  writeFileSync(join(repo, '.agents/config.jsonc'), JSON.stringify(config))
  git('commit', '-qam', `maxRounds ${n}`)
}

const finding = (id: string, severity: string, verdict: string) => ({
  id,
  severity,
  verdict,
  path: 'a.ts',
  line: 1,
  what: `${id} what`,
  action: 'act',
  foundBy: [],
  proofs: [],
})

// A state with something in every list, written by hand: no round produces all of it.
export const fullState = () => {
  const cost = (round: number) => ({ round, head: 'h', tokens: 1, usd: 0.5, noTokens: [], noUsd: [] })
  put(
    stateFile(),
    JSON.stringify({
      branch: 'feat/1/x',
      round: 4,
      reviewed: 'abc',
      result: {
        round: 4,
        base: 'b',
        head: 'h',
        scope: 'first round',
        lenses: ['code'],
        findings: [
          finding('f1', 'note', 'unverified'),
          finding('f2', 'blocker', 'confirmed'),
          finding('f3', 'warning', 'withdrawn'),
        ],
        refuted: [finding('f4', 'warning', 'refuted'), finding('f5', 'blocker', 'refuted')],
        failed: [{ lens: 'code', agent: 'claude x', error: 'boom' }],
        partial: [{ lens: 'tests', agent: 'claude y', lines: ['l1', 'l2'], reply: 'r' }],
        skipped: [],
        closed: [{ ...finding('f6', 'warning', 'unverified'), closedBy: 'f0', closedWhat: 'the old text' }],
        blocking: ['blocker', 'warning'],
        cost: 1.5,
        tokens: 2000,
        noTokens: [],
        noUsd: [],
      },
      rounds: [cost(1), cost(2), cost(3), cost(4)],
    }),
  )
  put(ledgerFile(), JSON.stringify({ branch: 'feat/1/x', closed: ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id })) }))
}

// One jq expression on the document of status.
export const query = (expression: string, ...flags: string[]) => lntt(['status', `--query=${expression}`, ...flags])
