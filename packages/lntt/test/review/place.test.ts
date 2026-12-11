import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, test } from 'node:test'
import { CONFIG, commit, git, ledgerFile, lntt, put, repo, state, stateFile, storeDir } from './harness.ts'

// One state and one ledger per branch, in the clone's common git directory unless the
// operator or the project names another place.
describe("where lntt review keeps a branch's rounds", () => {
  const note = '- [note] (no anchor) — n — a'
  const dirs: string[] = []
  const temp = (name: string) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), `lntt-review-${name}-`)))
    dirs.push(dir)
    return dir
  }
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })
  // A home with an operator profile; HOME decides which profile lntt reads.
  const home = (profile: object) => {
    const dir = temp('home')
    mkdirSync(join(dir, '.agents'))
    writeFileSync(join(dir, '.agents/operator.jsonc'), JSON.stringify(profile))
    return dir
  }

  test('two branches reviewed in turn in one worktree each keep their round and their ledger', () => {
    assert.equal(lntt(['--base', 'main'], { FAKE_REVIEW: note }).code, 1)
    commit(3)
    assert.equal(lntt(['--base', 'main'], { FAKE_REVIEW: note }).code, 1)
    const x = readFileSync(ledgerFile('feat/1/x'), 'utf8')
    git('switch', '-q', 'main')
    git('switch', '-qc', 'feat/2/y')
    commit(7)
    assert.equal(lntt(['--base', 'main'], { FAKE_REVIEW: note }).code, 1)
    assert.deepEqual([state('feat/2/y').round, state('feat/2/y').rounds.length], [1, 1])
    assert.equal(JSON.parse(readFileSync(ledgerFile('feat/2/y'), 'utf8')).branch, 'feat/2/y')
    assert.deepEqual([state('feat/1/x').round, state('feat/1/x').rounds.length], [2, 2], "x's rounds are x's")
    assert.equal(readFileSync(ledgerFile('feat/1/x'), 'utf8'), x, "x's ledger is untouched")

    git('switch', '-q', 'feat/1/x')
    commit(4)
    assert.equal(lntt(['--base', 'main'], { FAKE_REVIEW: note }).code, 1)
    assert.equal(state('feat/1/x').round, 3, 'back on x, the next round is its third')
    assert.equal(state('feat/2/y').round, 1)
  })

  test("a branch's state is found from another worktree of the clone, and the lock and progress stay with each", () => {
    assert.equal(lntt(['--base', 'main']).code, 0)
    git('switch', '-q', 'main')
    const other = join(temp('worktree'), 'wt')
    git('worktree', 'add', '-q', other, 'feat/1/x')
    const seen = JSON.parse(lntt(['status', '--json'], {}, other).out)
    assert.equal(seen.state.round, 1)
    assert.equal(seen.state.branch, 'feat/1/x')

    writeFileSync(join(other, 'a.ts'), 'export const a = 8\n')
    execFileSync('git', ['commit', '-qam', 'from the worktree'], { cwd: other })
    const r = lntt(['--base', 'main'], {}, other)
    assert.equal(r.code, 0, r.err)
    assert.equal(state().round, 2, 'the worktree continued the branch where the first left it')
    const own = join(repo, '.git/worktrees/wt')
    assert.equal(existsSync(join(own, 'lntt-review.progress')), true, "the worktree's own progress")
    assert.equal(existsSync(join(repo, '.git/lntt-review.progress')), true, "and the main checkout's own")
    assert.deepEqual(readdirSync(storeDir()).sort(), ['ledger', 'state'], 'no lock or progress in the place')
  })

  test("the operator's place is used, with a folder per repository; the project's is the default and loses to it", () => {
    git('remote', 'add', 'origin', 'git@github.com:org/proj.git')
    const mine = temp('mine')
    const theirs = temp('theirs')
    const config = JSON.parse(CONFIG)
    config.delivery.review.stateDir = theirs
    writeFileSync(join(repo, '.agents/config.jsonc'), JSON.stringify(config))
    git('commit', '-qam', 'the project names a place')

    assert.equal(lntt(['--base', 'main']).code, 0)
    assert.equal(existsSync(stateFile('feat/1/x', join(theirs, 'org/proj'))), true, "the project's place")
    assert.equal(existsSync(stateFile()), false, 'not the common directory')

    const env = { HOME: home({ review: { stateDir: mine } }) }
    commit(5)
    assert.equal(lntt(['--base', 'main'], env).code, 0)
    assert.equal(existsSync(stateFile('feat/1/x', join(mine, 'org/proj'))), true, "the operator's place wins")
    assert.equal(JSON.parse(lntt(['status', '--json'], env).out).state.round, 1, 'and holds the branch from now on')
  })

  test("an operator's place that is not absolute stops a round and status alike, with the reason", () => {
    const HOME = home({ review: { stateDir: 'relative/dir' } })
    for (const args of [['--base', 'main'], ['status']]) {
      const r = lntt(args, { HOME })
      assert.equal(r.code, 1, args.join(' '))
      assert.match(r.err, /review\.stateDir must be an absolute path or start with ~: relative\/dir/, args.join(' '))
    }
  })

  describe('--prune', () => {
    const origin = () => {
      const dir = temp('origin')
      execFileSync('git', ['init', '-q', '--bare', '-b', 'main', join(dir, 'origin.git')])
      git('remote', 'add', 'origin', join(dir, 'origin.git'))
      git('push', '-q', 'origin', 'main:main')
      return dir
    }
    // A local branch whose upstream the remote then deleted, as GitHub does when it merges.
    const merged = (name: string) => {
      git('branch', name, 'main')
      git('push', '-q', '-u', 'origin', name)
      git('push', '-q', 'origin', '--delete', name)
      git('fetch', '-q', '--prune', 'origin')
    }
    const record = (branch: string) => {
      put(stateFile(branch), JSON.stringify({ branch }))
      put(ledgerFile(branch), JSON.stringify({ branch, closed: [] }))
    }

    test('removes what no branch holds any more or whose upstream is gone, and keeps the rest', () => {
      origin()
      merged('feat/merged')
      merged('feat/busy')
      git('branch', 'feat/live', 'main')
      git('push', '-q', 'origin', 'main:refs/heads/feat/remote-only')
      git('fetch', '-q', 'origin')
      git('worktree', 'add', '-q', join(temp('worktree'), 'busy'), 'feat/busy')
      for (const b of ['feat/1/x', 'feat/old', 'feat/merged', 'feat/busy', 'feat/live', 'feat/remote-only']) record(b)
      // A file that cannot be read goes with its branch.
      put(stateFile('feat/old'), '{')

      const dry = lntt(['status', '--prune', '--dry-run'])
      assert.equal(dry.code, 0, dry.err)
      assert.equal(
        dry.out,
        'lntt review: would prune feat/merged (its upstream is gone)\n' +
          'lntt review: would prune feat/old (no branch of that name is left)\n',
      )
      assert.equal(existsSync(stateFile('feat/old')), true, 'a dry run removes nothing')

      const r = lntt(['status', '--prune'])
      assert.equal(r.code, 0, r.err)
      assert.equal(
        r.out,
        'lntt review: pruned feat/merged (its upstream is gone): state and ledger\n' +
          'lntt review: pruned feat/old (no branch of that name is left): state and ledger\n',
      )
      for (const gone of ['feat/merged', 'feat/old']) {
        assert.equal(existsSync(stateFile(gone)) || existsSync(ledgerFile(gone)), false, gone)
      }
      // The current branch, one checked out in a worktree, a live one, one that only a remote holds.
      for (const kept of ['feat/1/x', 'feat/busy', 'feat/live', 'feat/remote-only']) {
        assert.equal(existsSync(stateFile(kept)) && existsSync(ledgerFile(kept)), true, kept)
      }
      assert.equal(lntt(['status', '--prune']).out, 'lntt review: nothing to prune\n')
    })

    test('takes nothing else, and --dry-run goes with it', () => {
      assert.equal(lntt(['status', '--prune', '--json']).code, 2)
      assert.equal(lntt(['status', '--prune', '--clear']).code, 2)
      assert.equal(lntt(['status', '--prune', '--query=.']).code, 2)
      assert.equal(lntt(['status', '--dry-run']).code, 2)
    })
  })

  describe('a state in the old place, the worktree’s git directory', () => {
    const old = (name = 'lntt-review.json') => join(repo, '.git', name)

    test('is read once: moved to the file of the branch it names, with a line saying so', () => {
      assert.equal(lntt(['--base', 'main'], { FAKE_REVIEW: note }).code, 1)
      renameSync(stateFile(), old())
      renameSync(ledgerFile(), old('lntt-review-ledger.json'))
      const r = lntt(['status', '--json'])
      assert.equal(JSON.parse(r.out).state.round, 1)
      assert.match(
        r.err,
        /^lntt review: moved the state of feat\/1\/x from .+lntt-review\.json to .+feat%2F1%2Fx\.json$/m,
      )
      assert.match(r.err, /^lntt review: moved the ledger of feat\/1\/x /m)
      assert.equal(existsSync(old()) || existsSync(old('lntt-review-ledger.json')), false, 'never read again')
      assert.equal(existsSync(stateFile()) && existsSync(ledgerFile()), true)
      assert.equal(lntt(['status']).err, '', 'said once')
    })
  })

  test('a state file that names another branch than its own file is not read', () => {
    assert.equal(lntt(['--base', 'main']).code, 0)
    const saved = JSON.parse(readFileSync(stateFile(), 'utf8'))
    put(stateFile('feat/2/y'), JSON.stringify(saved))
    git('switch', '-qc', 'feat/2/y')
    const r = lntt(['status'])
    assert.equal(r.code, 1)
    assert.match(r.err, /state\/feat%2F2%2Fy\.json cannot be read: pnpm exec lntt review status --clear removes it/)
    // A round or the cost would otherwise write over it.
    for (const args of [['cost'], ['--base', 'main']]) {
      const refused = lntt(args)
      assert.equal(refused.code, 1, args.join(' '))
      assert.match(refused.err, /state\/feat%2F2%2Fy\.json cannot be read/, args.join(' '))
    }
  })

  test('a branch name is a file name with its capitals encoded, so a case-insensitive filesystem tells two apart', () => {
    git('switch', '-qc', 'Fix/A', 'feat/1/x')
    assert.equal(lntt(['--base', 'main']).code, 0)
    assert.equal(existsSync(join(storeDir(), 'state', '%46ix%2F%41.json')), true)
    assert.equal(state('Fix/A').branch, 'Fix/A')
  })

  test('--clear of a ledger with no state: refused until the branch is merged; a detached HEAD has nothing', () => {
    put(ledgerFile(), JSON.stringify({ branch: 'feat/1/x', closed: [] }))
    const refused = lntt(['status', '--clear'])
    assert.equal(refused.code, 1)
    assert.match(refused.err, /nothing cleared$/m)
    assert.equal(existsSync(ledgerFile()), true)

    const dir = temp('origin')
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', join(dir, 'origin.git')])
    git('remote', 'add', 'origin', join(dir, 'origin.git'))
    git('push', '-q', 'origin', 'feat/1/x:main')
    git('fetch', '-q', 'origin')
    const r = lntt(['status', '--clear'])
    assert.equal(r.code, 0, r.err)
    assert.equal(r.out, "lntt review: cleared feat/1/x's ledger\n")
    assert.equal(existsSync(ledgerFile()), false)

    put(ledgerFile(), JSON.stringify({ branch: 'feat/1/x', closed: [] }))
    git('switch', '-q', '--detach')
    assert.equal(lntt(['status', '--clear']).out, 'lntt review: nothing to clear\n')
    assert.equal(existsSync(ledgerFile()), true)
  })

  test('--prune leaves a file whose name is not an encoded branch, and takes a state for HEAD that no ref holds', () => {
    const dir = temp('origin')
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', join(dir, 'origin.git')])
    git('remote', 'add', 'origin', join(dir, 'origin.git'))
    git('push', '-q', 'origin', 'main:main')
    git('fetch', '-q', 'origin')
    git('remote', 'set-head', 'origin', 'main')
    put(join(storeDir(), 'state', '%E0.json'), '{}')
    put(join(storeDir(), 'state', 'Feat%2FOld.json'), '{}')
    put(stateFile('HEAD'), '{}')
    const r = lntt(['status', '--prune'])
    assert.equal(r.out, 'lntt review: pruned HEAD (no branch of that name is left): state\n')
    assert.equal(existsSync(join(storeDir(), 'state', '%E0.json')), true)
    assert.equal(existsSync(join(storeDir(), 'state', 'Feat%2FOld.json')), true, 'not listed, not removed')
  })
})
