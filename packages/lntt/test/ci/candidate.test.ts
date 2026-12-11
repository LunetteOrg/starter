// `lntt ci candidate`, the binary, with a gh on the PATH that answers from a record and git on a
// repository of its own.

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { git, repo, write } from './helpers.ts'

const BIN = resolve(dirname(fileURLToPath(import.meta.url)), '../../bin/lntt.ts')

let root: string
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('lntt ci candidate', () => {
  const CONFIG = {
    delivery: {
      candidate: { prefix: 'candidate/' },
      automated: [{ author: 'dependabot[bot]', branch: 'dependabot/', runs: 'after-approval', ci: 'full' }],
    },
  }

  // A gh that answers the open-candidate query and the comparison of the base with it
  // (`cases`, shell case branches, first), and records every call.
  function candidate(event: unknown, ...args: string[]) {
    return candidateWith('', event, ...args)
  }

  // A null event: no GITHUB_EVENT_PATH, as in a terminal.
  function candidateWith(cases: string, event: unknown, ...args: string[]) {
    if (event !== null) write(root, { '.git/event.json': JSON.stringify(event) })
    write(root, {
      '.git/bin/gh': `#!/bin/sh\necho "$*" >> "${root}/.git/gh.log"\ncase "$*" in ${cases} *"--state open"*) echo '[{"number":40,"headRefName":"candidate/4","body":""}]';; *compare/*) echo '{"behindBy":0,"base":"b"}';; esac\n`,
    })
    execFileSync('chmod', ['+x', join(root, '.git/bin/gh')])
    return spawnSync(process.execPath, [BIN, 'ci', 'candidate', ...args], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${join(root, '.git/bin')}:${process.env.PATH}`,
        GITHUB_REPOSITORY: 'o/r',
        GITHUB_EVENT_PATH: event === null ? '' : join(root, '.git/event.json'),
        // The identity the workflow gives git, for the rebase the follow step makes.
        GIT_AUTHOR_NAME: 'bot',
        GIT_AUTHOR_EMAIL: 'bot@example.com',
        GIT_COMMITTER_NAME: 'bot',
        GIT_COMMITTER_EMAIL: 'bot@example.com',
      },
    })
  }

  const opened = (fields = {}) => ({
    action: 'opened',
    pull_request: {
      number: 7,
      title: 't',
      body: 'Closes #3',
      base: { ref: 'main' },
      head: { ref: 'feat/3/x' },
      labels: [],
      ...fields,
    },
  })

  test('without delivery.candidate it does nothing, with a notice', () => {
    root = repo({})
    const out = candidate(opened())
    assert.equal(out.status, 0, out.stderr)
    assert.match(out.stdout, /::notice::no delivery\.candidate/)
  })

  test('a pull request opened into main moves onto the open candidate (dry run)', () => {
    root = repo({ '.agents/config.jsonc': JSON.stringify(CONFIG) })
    const out = candidate(opened(), '--dry-run')
    assert.equal(out.status, 0, out.stderr)
    assert.match(out.stdout, /\[dry-run\] gh pr edit 7 --repo o\/r --base candidate\/4/)
    assert.match(out.stdout, /\[dry-run\] gh pr comment 7/)
  })

  test("a bot's pull request (delivery.automated) opened into main stays there, with no write", () => {
    root = repo({ '.agents/config.jsonc': JSON.stringify(CONFIG) })
    const out = candidate(
      opened({ head: { ref: 'dependabot/npm_and_yarn/vite-7.1.0' }, user: { login: 'dependabot[bot]' } }),
      '--dry-run',
    )
    assert.equal(out.status, 0, out.stderr)
    assert.match(out.stdout, /it stays, a pull request of dependabot\[bot\] \(delivery\.automated\) stays on main/)
    assert.doesNotMatch(out.stdout, /\[dry-run\] gh pr (edit|comment) 7/)
  })

  test('a hotfix stays on main and reads nothing', () => {
    root = repo({ '.agents/config.jsonc': JSON.stringify(CONFIG) })
    const out = candidate(opened({ head: { ref: 'hotfix/login' } }))
    assert.equal(out.status, 0, out.stderr)
    assert.match(out.stdout, /it stays, a hotfix stays on main/)
  })

  test('a push event follows the base and does not crash on the missing pull request', () => {
    root = repo({ '.agents/config.jsonc': JSON.stringify(CONFIG) })
    const out = candidate({ ref: 'refs/heads/main', before: 'a', after: 'b' })
    assert.equal(out.status, 0, out.stderr)
    assert.match(out.stdout, /candidate: follow main: main is an ancestor of candidate\/4/)
  })

  // origin holds main and candidate/4 (an empty commit on main); main then moves. The answers of gh
  // that say so, with both commits.
  function movedBase() {
    const remote = join(root, '.git/remote.git')
    git(root, 'init', '-q', '--bare', '-b', 'main', remote)
    git(root, 'remote', 'add', 'origin', remote)
    git(root, 'switch', '-q', '-c', 'candidate/4', 'main')
    git(root, 'commit', '-q', '--allow-empty', '-m', 'chore: open candidate 4')
    const head = git(root, 'rev-parse', 'HEAD')
    git(root, 'switch', '-q', 'main')
    write(root, { 'fix.txt': 'hotfix\n' })
    git(root, 'add', 'fix.txt')
    git(root, 'commit', '-q', '-m', 'fix: hotfix')
    const base = git(root, 'rev-parse', 'HEAD')
    git(root, 'push', '-q', 'origin', 'main', 'candidate/4')
    const cases = `*"--state open"*) echo '[{"number":40,"headRefName":"candidate/4","headRefOid":"${head}","body":""}]';; *compare/*) echo '{"behindBy":1,"base":"${base}"}';; *graphql*) echo '[]';;`
    return { remote, head, cases }
  }

  test('--follow --dry-run prints the path and its reason, and the push it would make', () => {
    root = repo({ '.agents/config.jsonc': JSON.stringify(CONFIG) })
    const { remote, head, cases } = movedBase()
    const out = candidateWith(cases, null, '--follow', '--dry-run')
    assert.equal(out.status, 0, out.stderr)
    assert.match(out.stdout, /candidate: follow main: main moved and no pull request is open into candidate\/4: rebase/)
    assert.match(
      out.stdout,
      new RegExp(`\\[dry-run\\] git push --force-with-lease=refs/heads/candidate/4:${head} origin`),
    )
    assert.match(out.stdout, /\[dry-run\] gh pr comment 40/)
    assert.equal(git(remote, 'rev-parse', 'refs/heads/candidate/4'), head)
  })

  // The tokens of a workflow: gh's own for the repository, the Projects token for the boards, and
  // git's through its environment alone.
  function inActions<A>(tokens: Record<string, string>, run: () => A): A {
    const names = ['GITHUB_ACTIONS', 'GH_TOKEN', 'PROJECTS_GH_TOKEN']
    const before = names.map((name) => [name, process.env[name]] as const)
    for (const name of names) delete process.env[name]
    Object.assign(process.env, { GITHUB_ACTIONS: 'true', ...tokens })
    try {
      return run()
    } finally {
      for (const [name, value] of before) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
    }
  }

  test("in Actions the boards are asked with the Projects token, the rest with the repository's", () => {
    const squashed = opened({ base: { ref: 'candidate/4' }, merged: true })
    const run = (tokens: Record<string, string>) => {
      root = repo({ '.agents/config.jsonc': JSON.stringify(CONFIG) })
      return inActions(tokens, () =>
        candidateWith(
          `*projectItems*) echo "$GH_TOKEN" >> "${root}/.git/board.log"; echo '{"data":{"repository":{"issue":{"projectItems":{"nodes":[]}}}}}';; *"--state merged"*|*graphql*) echo "$GH_TOKEN" >> "${root}/.git/repository.log"; echo '[]';; *"--head candidate/4"*) echo '[{"number":40,"body":""}]';; *issues/3/comments*) ;; *issues/3*) echo '{"state":"open","isPr":false}';;`,
          { ...squashed, action: 'closed' },
          '--dry-run',
        ),
      )
    }
    const both = run({ GH_TOKEN: 'of-the-repository', PROJECTS_GH_TOKEN: 'of-the-projects' })
    assert.equal(both.status, 0, both.stderr)
    assert.equal(readFileSync(join(root, '.git/board.log'), 'utf8'), 'of-the-projects\n')
    assert.match(readFileSync(join(root, '.git/repository.log'), 'utf8'), /^(of-the-repository\n)+$/)
    rmSync(root, { recursive: true, force: true })
    const one = run({ GH_TOKEN: 'of-the-repository' })
    assert.equal(one.status, 0, one.stderr)
    assert.match(one.stdout, /::notice title=Board not moved::no token with the Projects permission: #3 stay/)
    assert.equal(existsSync(join(root, '.git/board.log')), false)
  })

  test('in Actions git gets the token through its environment, never through its arguments', () => {
    root = repo({ '.agents/config.jsonc': JSON.stringify(CONFIG) })
    const { cases } = movedBase()
    const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
    write(root, {
      '.git/bin/git': `#!/bin/sh\necho "$GIT_CONFIG_KEY_0 $GIT_CONFIG_VALUE_0" >> "${root}/.git/git-env.log"\necho "$*" >> "${root}/.git/git-args.log"\nexec "${real}" "$@"\n`,
    })
    execFileSync('chmod', ['+x', join(root, '.git/bin/git')])
    const out = inActions({ GH_TOKEN: 'secret' }, () => candidateWith(cases, null, '--follow', '--dry-run'))
    assert.equal(out.status, 0, out.stderr)
    const header = `AUTHORIZATION: basic ${Buffer.from('x-access-token:secret').toString('base64')}`
    const environments = readFileSync(join(root, '.git/git-env.log'), 'utf8').trim().split('\n')
    assert.deepEqual([...new Set(environments)], [`http.https://github.com/.extraheader ${header}`])
    const said = `${readFileSync(join(root, '.git/git-args.log'), 'utf8')}${out.stdout}${out.stderr}`
    assert.match(said, /^fetch /m)
    assert.ok(!said.includes('secret') && !said.includes(header))
  })

  test('--pr from a terminal handles its pull request and does not follow the base', () => {
    root = repo({ '.agents/config.jsonc': JSON.stringify(CONFIG) })
    const out = candidateWith(
      `*"pr view 7"*) echo '{"number":7,"title":"t","body":"Closes #3","baseRefName":"main","headRefName":"feat/3/x","labels":[],"mergedAt":null}';; *compare/*) echo '{"behindBy":1,"base":"b"}';;`,
      null,
      '--pr',
      '7',
      '--dry-run',
    )
    assert.equal(out.status, 0, out.stderr)
    assert.match(out.stdout, /\[dry-run\] gh pr edit 7 --repo o\/r --base candidate\/4/)
    assert.match(out.stdout, /candidate: follow main: no git client in this run.*--follow/)
    assert.doesNotMatch(out.stdout, /git push/)
    assert.doesNotMatch(readFileSync(join(root, '.git/gh.log'), 'utf8'), /compare\//)
  })

  // An event of a pull request from this repository: its head and base repositories.
  const REPO = { full_name: 'o/r' }
  const own = (fields: { head?: { ref: string; repo?: unknown }; [key: string]: unknown } = {}) => {
    const event = opened(fields)
    return {
      ...event,
      pull_request: {
        ...event.pull_request,
        base: { ...event.pull_request.base, repo: REPO },
        head: { ...event.pull_request.head, repo: REPO, ...fields.head },
      },
    }
  }

  test('--guard passes a pull request into main that is the candidate, and reads nothing', () => {
    root = repo({ '.agents/config.jsonc': JSON.stringify(CONFIG) })
    const out = candidate(own({ head: { ref: 'candidate/4' } }), '--guard')
    assert.equal(out.status, 0, out.stderr)
    assert.match(out.stdout, /candidate guard: #7 passes: candidate\/4 is the candidate/)
    assert.equal(existsSync(join(root, '.git/gh.log')), false)
  })

  test('--guard fails a pull request left on main, naming the remedy as an error annotation', () => {
    root = repo({ '.agents/config.jsonc': JSON.stringify(CONFIG) })
    const out = candidate(own({ action: 'synchronize', user: { login: 'octocat' } }), '--guard')
    assert.equal(out.status, 1, out.stdout)
    assert.match(out.stdout, /::error title=Not on the candidate::#7 targets main.*pnpm exec lntt ci candidate --pr 7/)
    assert.equal(existsSync(join(root, '.git/gh.log')), false)
  })

  test("--guard reads the pull request's author from the event: Dependabot passes", () => {
    root = repo({ '.agents/config.jsonc': JSON.stringify(CONFIG) })
    const out = candidate(
      own({ head: { ref: 'dependabot/npm_and_yarn/vite-7.1.0' }, user: { login: 'dependabot[bot]' } }),
      '--guard',
    )
    assert.equal(out.status, 0, out.stdout)
    assert.match(out.stdout, /a pull request of dependabot\[bot\] \(delivery\.automated\) stays on main/)
  })

  test('--guard --pr reads whether the head is a fork: a fork named like the candidate fails', () => {
    root = repo({ '.agents/config.jsonc': JSON.stringify(CONFIG) })
    const out = candidateWith(
      `*"pr view 8"*isCrossRepository*) echo '{"number":8,"title":"t","body":"","baseRefName":"main","headRefName":"candidate/1","labels":[],"mergedAt":null,"isCrossRepository":true}';;`,
      null,
      '--guard',
      '--pr',
      '8',
    )
    assert.equal(out.status, 1, out.stdout)
    assert.match(out.stdout, /::error title=Not on the candidate::#8 targets main/)
  })

  test('--guard --pr reads the pull request with gh, its author included', () => {
    root = repo({ '.agents/config.jsonc': JSON.stringify(CONFIG) })
    const out = candidateWith(
      // The author only when --json asks for it, as gh does.
      `*"pr view 7"*author*) echo '{"number":7,"title":"t","body":"","baseRefName":"main","headRefName":"dependabot/npm_and_yarn/x","labels":[],"mergedAt":null,"author":{"login":"app/dependabot"},"isCrossRepository":false}';; *"pr view 7"*) echo '{"number":7,"title":"t","body":"","baseRefName":"main","headRefName":"dependabot/npm_and_yarn/x","labels":[],"mergedAt":null}';;`,
      null,
      '--guard',
      '--pr',
      '7',
    )
    assert.equal(out.status, 0, out.stdout)
    assert.match(out.stdout, /a pull request of app\/dependabot \(delivery\.automated\) stays on main/)
  })

  test('--guard reads the fork from the event: a fork named like the candidate fails', () => {
    root = repo({ '.agents/config.jsonc': JSON.stringify(CONFIG) })
    const out = candidate(own({ head: { ref: 'candidate/1', repo: { full_name: 'someone/r' } } }), '--guard')
    assert.equal(out.status, 1, out.stdout)
    assert.match(out.stdout, /::error title=Not on the candidate::#7 targets main/)
  })

  for (const flags of [
    ['--follow'],
    ['--dry-run'],
    ['--merged'],
    ['--event', 'opened'],
    ['--head-ref', 'x'],
    ['--labels', 'a'],
  ]) {
    test(`--guard with ${flags[0]} is a usage error`, () => {
      root = repo({ '.agents/config.jsonc': JSON.stringify(CONFIG) })
      const out = candidate(opened(), '--guard', ...flags)
      assert.equal(out.status, 2)
      assert.match(out.stderr, new RegExp(`--guard takes no ${flags[0]}`))
    })
  }

  for (const [what, event, flags, message] of [
    ['without an event or --pr', null, [], /--guard without --pr reads the pull request from GITHUB_EVENT_PATH/],
    ['on a push event', { ref: 'refs/heads/main' }, [], /--guard runs on a pull_request event/],
    ['with --pr that is not a number', null, ['--pr', 'x'], /--pr takes a number, not x/],
    ['with --pr 0', null, ['--pr', '0'], /--pr takes a number, not 0/],
  ] as const) {
    test(`--guard ${what} is a usage error`, () => {
      root = repo({ '.agents/config.jsonc': JSON.stringify(CONFIG) })
      const out = candidate(event, '--guard', ...flags)
      assert.equal(out.status, 2, out.stdout)
      assert.match(out.stderr, message)
    })
  }

  for (const flags of [
    ['--pr', '7'],
    ['--event', 'opened'],
    ['--head-ref', 'feat/3/x'],
    ['--labels', 'a'],
    ['--merged'],
  ]) {
    test(`--follow with ${flags[0]} is a usage error`, () => {
      root = repo({ '.agents/config.jsonc': JSON.stringify(CONFIG) })
      const out = candidateWith('', null, '--follow', ...flags)
      assert.equal(out.status, 2)
      assert.match(out.stderr, new RegExp(`--follow takes no ${flags[0]}`))
      assert.equal(existsSync(join(root, '.git/gh.log')), false)
    })
  }

  test('an event without a pull request that is no push to the base does nothing', () => {
    root = repo({ '.agents/config.jsonc': JSON.stringify(CONFIG) })
    const out = candidate({ ref: 'refs/heads/other', before: 'a', after: 'b' })
    assert.equal(out.status, 0, out.stderr)
    assert.match(out.stdout, /^candidate: event refs\/heads\/other, nothing to do\.$/m)
    assert.doesNotMatch(out.stdout, /candidate: follow/)
    assert.equal(existsSync(join(root, '.git/gh.log')), false)
  })
})
