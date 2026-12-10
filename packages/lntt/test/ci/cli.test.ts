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

  test('--follow --dry-run prints the path and its reason, and the push it would make', () => {
    root = repo({ '.agents/config.jsonc': JSON.stringify(CONFIG) })
    // origin holds main and candidate/4 (an empty commit on main); main then moves.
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
    const out = candidateWith(
      `*"--state open"*) echo '[{"number":40,"headRefName":"candidate/4","headRefOid":"${head}","body":""}]';; *compare/*) echo '{"behindBy":1,"base":"${base}"}';; *graphql*) echo '[]';;`,
      null,
      '--follow',
      '--dry-run',
    )
    assert.equal(out.status, 0, out.stderr)
    assert.match(out.stdout, /candidate: follow main: main moved and no pull request is open into candidate\/4: rebase/)
    assert.match(
      out.stdout,
      new RegExp(`\\[dry-run\\] git push --force-with-lease=refs/heads/candidate/4:${head} origin`),
    )
    assert.match(out.stdout, /\[dry-run\] gh pr comment 40/)
    assert.equal(git(remote, 'rev-parse', 'refs/heads/candidate/4'), head)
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

describe('lntt ci proved', () => {
  const SHA = 'a'.repeat(40)
  const HEAD = 'b'.repeat(40)
  const BEFORE = 'c'.repeat(40)
  const TREE = 'f'.repeat(40)

  // The API of a push that rebase-merged #7, up to date with main, its full CI green;
  // a path it does not know fails, as on an API error. Every call is logged.
  const API: Record<string, unknown> = {
    [`repos/o/r/git/commits/${SHA}`]: { tree: { sha: TREE } },
    [`repos/o/r/git/commits/${HEAD}`]: { tree: { sha: TREE } },
    [`repos/o/r/commits/${SHA}/pulls`]: [
      { number: 7, merged_at: '2026-10-27T10:00:00Z', base: { ref: 'main' }, head: { sha: HEAD } },
    ],
    [`repos/o/r/compare/${BEFORE}...${HEAD}`]: { status: 'ahead' },
    [`repos/o/r/actions/workflows/ci.yml/runs?head_sha=${HEAD}&per_page=100`]: {
      workflow_runs: [{ id: 11, event: 'pull_request', status: 'completed', conclusion: 'success', html_url: 'u/11' }],
    },
    'repos/o/r/actions/runs/11/jobs?per_page=100': {
      jobs: [{ name: 'ci', conclusion: 'success', steps: [{ name: 'Full CI', conclusion: 'success' }] }],
    },
  }

  // `event` is the push event's body, written as GITHUB_EVENT_PATH; GITHUB_REPOSITORY
  // set to '' leaves the repository to `gh repo view`.
  function proved(api: Record<string, unknown>, extra: Record<string, string> & { event?: string }, ...args: string[]) {
    root = repo({})
    const cases = Object.entries(api)
      .map(([path, answer]) => `  '${path}') echo '${JSON.stringify(answer)}';;`)
      .join('\n')
    write(root, {
      '.git/bin/gh': `#!/bin/sh\necho "$*" >> "${root}/.git/gh.log"\n[ "$1 $2" = "repo view" ] && { echo o/r; exit 0; }\ncase "$2" in\n${cases}\n  *) echo "HTTP 502" >&2; exit 1;;\nesac\n`,
    })
    execFileSync('chmod', ['+x', join(root, '.git/bin/gh')])
    const { event, ...vars } = extra
    if (event !== undefined) write(root, { '.git/event.json': event })
    return spawnSync(process.execPath, [BIN, 'ci', 'proved', ...args], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${join(root, '.git/bin')}:${process.env.PATH}`,
        GITHUB_REPOSITORY: 'o/r',
        GITHUB_ACTIONS: '',
        GITHUB_WORKFLOW_REF: '',
        GITHUB_SHA: '',
        GITHUB_REF_NAME: '',
        GITHUB_EVENT_PATH: event === undefined ? '' : join(root, '.git/event.json'),
        ...vars,
      },
    })
  }

  // The push run's own environment: the sha, the branch, the workflow and the event.
  function actions(event: unknown): Record<string, string> & { event: string } {
    return {
      GITHUB_ACTIONS: 'true',
      GITHUB_SHA: SHA,
      GITHUB_REF_NAME: 'main',
      GITHUB_WORKFLOW_REF: 'o/r/.github/workflows/ci.yml@refs/heads/main',
      event: typeof event === 'string' ? event : JSON.stringify(event),
    }
  }

  test('from a terminal, the repository comes from gh and the sha from HEAD', () => {
    const result = proved(API, { GITHUB_REPOSITORY: '' }, '--job', 'ci', '--workflow', 'ci.yml', '--before', BEFORE)
    assert.equal(result.status, 1)
    const head = git(root, 'rev-parse', 'HEAD')
    const calls = readFileSync(join(root, '.git/gh.log'), 'utf8')
    assert.match(calls, /^repo view /m)
    assert.match(calls, new RegExp(`^api repos/o/r/commits/${head}/pulls$`, 'm'))
  })

  test('in a push run, a proved tree exits 0 with a notice naming the run', () => {
    const result = proved(API, actions({ before: BEFORE }), '--job', 'ci', '--step', 'Full CI')
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /^::notice title=Tree already proved::proved: .*#7.*u\/11/)
    const calls = readFileSync(join(root, '.git/gh.log'), 'utf8')
    assert.match(calls, new RegExp(`api repos/o/r/compare/${BEFORE}\\.\\.\\.${HEAD}`))
    assert.match(calls, /api repos\/o\/r\/actions\/workflows\/ci\.yml\/runs/)
  })

  test('the options name the push from a terminal', () => {
    const result = proved(
      API,
      {},
      ...['--job', 'ci', '--workflow', 'ci.yml', '--sha', SHA, '--before', BEFORE, '--branch', 'main'],
    )
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /^proved: /)
  })

  test('the marker step is read from --step', () => {
    const result = proved(API, actions({ before: BEFORE }), '--job', 'ci', '--step', 'Smoke')
    assert.equal(result.status, 1)
    assert.match(result.stdout, /step Smoke/)
  })

  test('an event with no previous tip, or unreadable, is not proved', () => {
    for (const event of [{}, { before: null }, { before: 7 }, 'not json']) {
      const result = proved(API, actions(event), '--job', 'ci')
      assert.equal(result.status, 1)
      assert.match(result.stdout, /^::notice title=Full run::not proved: no previous tip/)
    }
  })

  test('an API error is not proved: exit 1, with the reason', () => {
    const result = proved({}, actions({ before: BEFORE }), '--job', 'ci')
    assert.equal(result.status, 1)
    assert.match(result.stdout, /^::notice title=Full run::not proved: .*HTTP 502/)
  })

  test('no job, or no workflow outside Actions, is a usage error', () => {
    for (const args of [
      ['--workflow', 'ci.yml'],
      ['--job', 'ci'],
    ]) {
      const result = proved(API, {}, ...args)
      assert.equal(result.status, 2)
      assert.match(result.stderr, /--job|--workflow/)
    }
  })
})
