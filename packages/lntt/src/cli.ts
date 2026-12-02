// The commands bin/lntt.ts hands to this module (usage: bin/lntt.ts): each is parsed here, where a
// usage error exits 2 before Effect loads, then run on Effect by its own module.

import { cwd, stderr, stdout } from 'node:process'
import { exit } from './exit.ts'
import type { SyncCommand } from './sync/command.ts'

const USAGE = [
  'usage: lntt path | validate | get <key> | set <key> <json> | operator [get <key> | sources]',
  '       lntt sync | guide [<skill>]',
  '       lntt check [<area> [<check>]] [--base <ref>] [--json] [--query <jq>] | check cite <path:line>...',
  '       lntt refs [--cached] [<text>...]',
  '       lntt board sync [--apply | --check] | board ready [--apply]',
  '       lntt branch name|check|rename [...]',
  '       lntt worktree start --issue <n> [...]',
  '       lntt ci local|candidate [...]',
].join('\n')

function usage(): never {
  stderr.write(`${USAGE}\n`)
  exit(2)
}

// `lntt <command> [...]`, every command but `ci` (./ci/cli.ts).
export async function main(args: string[]): Promise<void> {
  const [command, key] = args
  const sync = syncCommand(command, key, args.length)
  if (sync !== null) {
    // On Effect (src/sync/command.ts), loaded only for these commands.
    const { runSync } = await import('./sync/command.ts')
    return runSync(sync)
  }
  run(command)
}

// `lntt sync` or `lntt guide [<skill>]` from its arguments, null for any other command: usage,
// exit 2, before Effect loads.
function syncCommand(command: string | undefined, key: string | undefined, count: number): SyncCommand | null {
  if (command === 'sync') return count === 1 ? { kind: 'sync', cwd: cwd() } : usage()
  if (command === 'guide') {
    if (count > 2) usage()
    return key === undefined ? { kind: 'guide' } : { kind: 'guide', name: key }
  }
  return null
}

function run(command: string | undefined): void {
  switch (command) {
    // Asked for, the usage is the answer: stdout, exit 0 (`npx @lntt/lntt --help`).
    case '--help':
    case '-h':
    case 'help':
      stdout.write(`${USAGE}\n`)
      break
    default:
      usage()
  }
}
