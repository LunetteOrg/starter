// The library's review (src/lib/review.ts) as a script uses it: agents asked over its own Spawn, a
// round over its own asks, and what it throws.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  type Ask,
  askAll,
  headlessInvocation,
  parseFindings,
  parseReply,
  reviewConfig,
  roundRange,
  runRound,
  type Spawn,
  unreadableFindings,
} from '../../src/lib/index.ts'

describe('what the library refuses', () => {
  test('a lens with no brief, an agent with no read-only mode and an output that is no answer throw an Error', () => {
    const lens = { delivery: { review: { reviewers: { story: { with: [{ kind: 'claude' }] } } } } }
    assert.throws(
      () => reviewConfig(lens),
      new Error('delivery.review.reviewers.story needs a brief: no lens story ships'),
    )
    assert.throws(
      () => headlessInvocation({ kind: 'codex' }, 'P'),
      new Error('codex has no read-only headless mode here; the agents are claude, opencode'),
    )
    assert.throws(() => parseReply('claude', 'boom'), new Error('claude printed no JSON: boom'))
  })
})

describe('several agents at once', () => {
  test('all start before any ends; each answer stays with its job, a failure with its reason', async () => {
    const started: string[] = []
    const spawn: Spawn = (inv) => {
      started.push(inv.stdin ?? '')
      return new Promise((resolve, reject) =>
        setTimeout(() => {
          if (inv.stdin === 'B') reject(new Error('timed out after 1 minutes'))
          else resolve(JSON.stringify({ result: `re ${inv.stdin}`, session_id: inv.stdin, is_error: false }))
        }, 5),
      )
    }
    const results = await askAll(
      [
        { agent: { kind: 'claude' }, prompt: 'A' },
        { agent: { kind: 'claude' }, prompt: 'B' },
        { agent: { kind: 'claude' }, prompt: 'C' },
      ],
      spawn,
    )
    assert.deepEqual(started, ['A', 'B', 'C'])
    assert.deepEqual(results, [
      { ok: true, reply: { text: 're A', session: 'A', cost: null, tokens: null } },
      { ok: false, error: 'timed out after 1 minutes' },
      { ok: true, reply: { text: 're C', session: 'C', cost: null, tokens: null } },
    ])
  })

  test('reports each start and end, with the label and the time it took', async () => {
    const events: string[] = []
    const spawn: Spawn = (inv) =>
      inv.stdin === 'B'
        ? Promise.reject(new Error('exited 1'))
        : Promise.resolve(JSON.stringify({ result: 'r', session_id: 's', is_error: false, total_cost_usd: 0.5 }))
    await askAll(
      [
        { agent: { kind: 'claude' }, prompt: 'A', label: 'code · claude' },
        { agent: { kind: 'claude' }, prompt: 'B', label: 'tests · claude' },
      ],
      spawn,
      (event) =>
        events.push(
          `${event.label} ${event.type}${event.type === 'end' ? ` ${event.answer.ok} ${typeof event.ms}` : ''}`,
        ),
    )
    assert.deepEqual(events.slice(0, 2), ['code · claude start', 'tests · claude start'])
    assert.deepEqual(events.slice(2).sort(), ['code · claude end true number', 'tests · claude end false number'])
  })

  test('every agent is running before the first answers: the answers are held until all have started', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => {
      release = r
    })
    let started = 0
    const spawn: Spawn = async () => {
      started++
      if (started === 3) release()
      await gate
      return JSON.stringify({ result: 'r', session_id: 's', is_error: false })
    }
    const questions = ['A', 'B', 'C'].map((prompt) => ({ agent: { kind: 'claude' }, prompt }))
    const results = await askAll(questions, spawn)
    assert.equal(results.filter((r) => r.ok).length, 3)
  })

  test('an agent that cannot be started is a failure in its place, not a crash of the batch', async () => {
    const spawn: Spawn = async () => JSON.stringify({ result: 'r', session_id: 's', is_error: false })
    const results = await askAll(
      [
        { agent: { kind: 'codex' }, prompt: 'A' },
        { agent: { kind: 'claude' }, prompt: 'B' },
      ],
      spawn,
    )
    assert.equal(results[0]?.ok, false)
    assert.equal(results[1]?.ok, true)
  })

  test('at most `perProvider` agents of one provider at once; another provider is not held', async () => {
    const running: Record<string, number> = {}
    const peak: Record<string, number> = {}
    const spawn: Spawn = async (inv) => {
      const key = inv.command === 'claude' ? 'claude' : 'opencode'
      running[key] = (running[key] ?? 0) + 1
      peak[key] = Math.max(peak[key] ?? 0, running[key] as number)
      await new Promise((r) => setTimeout(r, 5))
      running[key] = (running[key] as number) - 1
      return key === 'claude'
        ? JSON.stringify({ result: 'r', session_id: 's', is_error: false })
        : JSON.stringify({ type: 'text', sessionID: 'ses_1', part: { messageID: 'm', text: 'r' } })
    }
    const questions = [
      ...Array.from({ length: 5 }, () => ({ agent: { kind: 'claude' }, prompt: 'P' })),
      ...Array.from({ length: 3 }, () => ({ agent: { kind: 'opencode', model: 'x/y' }, prompt: 'P' })),
    ]
    const results = await askAll(questions, spawn, () => {}, { perProvider: 2 })
    assert.equal(results.filter((a) => a.ok).length, 8)
    assert.deepEqual(peak, { claude: 2, opencode: 2 })
  })

  test('a start is reported when the agent starts, not while it waits for its turn', async () => {
    const events: string[] = []
    const spawn: Spawn = async () => {
      events.push('spawn')
      return JSON.stringify({ result: 'r', session_id: 's', is_error: false })
    }
    await askAll(
      [
        { agent: { kind: 'claude' }, prompt: 'A', label: 'a' },
        { agent: { kind: 'claude' }, prompt: 'B', label: 'b' },
      ],
      spawn,
      (e) => events.push(`${e.type} ${e.label}`),
      { perProvider: 1 },
    )
    assert.deepEqual(events, ['start a', 'spawn', 'end a', 'start b', 'spawn', 'end b'])
  })

  test('optional agents still running a grace after the others answered are stopped, as failures', {
    timeout: 5000,
  }, async () => {
    const stopped: string[] = []
    const spawn: Spawn = (inv, signal) =>
      inv.stdin === 'fast'
        ? Promise.resolve(JSON.stringify({ result: 'r', session_id: 's', is_error: false }))
        : new Promise((_, reject) => {
            signal?.addEventListener('abort', () => {
              stopped.push(inv.stdin)
              reject(new Error(String(signal.reason)))
            })
          })
    const results = await askAll(
      [
        { agent: { kind: 'claude' }, prompt: 'fast' },
        { agent: { kind: 'claude', optional: true }, prompt: 'slow' },
        { agent: { kind: 'claude', optional: true }, prompt: 'queued' },
      ],
      spawn,
      () => {},
      { perProvider: 1, optionalGraceMs: 10 },
    )
    assert.equal(results[0]?.ok, true)
    assert.deepEqual(
      results.slice(1).map((a) => (a.ok ? 'ok' : a.error)),
      ['stopped: the other agents answered 0s before', 'stopped: the other agents answered 0s before'],
    )
    assert.deepEqual(stopped, ['slow'], 'the queued one never started')
  })

  test('when every agent is optional, none is stopped early', { timeout: 5000 }, async () => {
    const ok = JSON.stringify({ result: 'r', session_id: 's', is_error: false })
    // One answers at once and one long after the grace: an answer of an optional agent
    // never starts the grace, so the slow one is awaited.
    const spawn: Spawn = (inv) =>
      inv.stdin === 'fast' ? Promise.resolve(ok) : new Promise((resolve) => setTimeout(() => resolve(ok), 50))
    const results = await askAll(
      [
        { agent: { kind: 'claude', optional: true }, prompt: 'fast' },
        { agent: { kind: 'claude', optional: true }, prompt: 'slow' },
      ],
      spawn,
      () => {},
      { optionalGraceMs: 1 },
    )
    assert.deepEqual(
      results.map((a) => a.ok),
      [true, true],
    )
  })

  test('optional agents have slots of their own: a required one of the same provider never waits behind them', {
    timeout: 5000,
  }, async () => {
    const order: string[] = []
    const spawn: Spawn = (inv, signal) => {
      if (inv.stdin === 'slow optional') {
        return new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error('stopped'))))
      }
      order.push(inv.stdin)
      return Promise.resolve(JSON.stringify({ result: 'r', session_id: 's', is_error: false }))
    }
    await askAll(
      [
        { agent: { kind: 'claude', optional: true }, prompt: 'slow optional' },
        { agent: { kind: 'claude' }, prompt: 'required' },
      ],
      spawn,
      () => {},
      { perProvider: 1, optionalGraceMs: 0 },
    )
    assert.deepEqual(order, ['required'])
  })

  test('a round signal stops every agent, required ones too, and those waiting never start', {
    timeout: 5000,
  }, async () => {
    const round = new AbortController()
    let started = 0
    const spawn: Spawn = (_inv, signal) => {
      started++
      // Once an agent runs, however long Effect took to load.
      setTimeout(() => round.abort('the round took longer than 60 minutes'), 10)
      return new Promise((_, reject) =>
        signal?.addEventListener('abort', () => reject(new Error(String(signal.reason)))),
      )
    }
    const pending = askAll(
      [
        { agent: { kind: 'claude' }, prompt: 'A' },
        { agent: { kind: 'claude' }, prompt: 'B' },
      ],
      spawn,
      () => {},
      { perProvider: 1, signal: round.signal },
    )
    const results = await pending
    assert.deepEqual(
      results.map((a) => (a.ok ? 'ok' : a.error)),
      ['the round took longer than 60 minutes', 'the round took longer than 60 minutes'],
    )
    assert.equal(started, 1)
  })

  test('a required agent that fails also starts the grace of the optional ones', { timeout: 5000 }, async () => {
    const spawn: Spawn = (inv, signal) =>
      inv.stdin === 'required'
        ? Promise.reject(new Error('exited 1'))
        : new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error(String(signal.reason)))))
    const results = await askAll(
      [
        { agent: { kind: 'claude' }, prompt: 'required' },
        { agent: { kind: 'claude', optional: true }, prompt: 'optional' },
      ],
      spawn,
      () => {},
      { optionalGraceMs: 5 },
    )
    assert.match(results[1]?.ok ? '' : (results[1]?.error ?? ''), /stopped/)
  })
})

// The grace starts with the answer of the last required agent: not with the first, not
// with an optional one. Each case orders two events (a required agent answering, an
// optional one stopped) by timers whose expiry order fixes the outcome, however loaded
// the machine is.
describe('the grace of the optional agents starts after the last required answer', () => {
  const ok = JSON.stringify({ result: 'r', session_id: 's', is_error: false })
  const answersAfter = (ms: number, log: string[], what: string) =>
    new Promise<string>((resolve) =>
      setTimeout(() => {
        log.push(what)
        resolve(ok)
      }, ms),
    )
  const hangsUntilStopped = (signal: AbortSignal | undefined, log: string[], what: string) =>
    new Promise<string>((_, reject) =>
      signal?.addEventListener('abort', () => {
        log.push(what)
        reject(new Error(String(signal.reason)))
      }),
    )

  test('after a slow required agent, not after the failed one that answered first', { timeout: 5000 }, async () => {
    const log: string[] = []
    const spawn: Spawn = (inv, signal) =>
      inv.stdin === 'fails'
        ? Promise.reject(new Error('exited 1'))
        : inv.stdin === 'slow'
          ? answersAfter(40, log, 'slow answered')
          : hangsUntilStopped(signal, log, 'optional stopped')
    const results = await askAll(
      [
        { agent: { kind: 'claude' }, prompt: 'fails' },
        { agent: { kind: 'claude' }, prompt: 'slow' },
        { agent: { kind: 'claude', optional: true }, prompt: 'optional' },
      ],
      spawn,
      () => {},
      { optionalGraceMs: 10 },
    )
    assert.deepEqual(log, ['slow answered', 'optional stopped'])
    assert.deepEqual(
      results.map((a) => a.ok),
      [false, true, false],
    )
  })

  test('an optional agent that answered first does not count as a required answer', { timeout: 5000 }, async () => {
    const log: string[] = []
    const spawn: Spawn = (inv, signal) =>
      inv.stdin === 'quick optional'
        ? Promise.resolve(ok)
        : inv.stdin === 'required'
          ? answersAfter(40, log, 'required answered')
          : hangsUntilStopped(signal, log, 'optional stopped')
    const results = await askAll(
      [
        { agent: { kind: 'claude', optional: true }, prompt: 'quick optional' },
        { agent: { kind: 'claude' }, prompt: 'required' },
        { agent: { kind: 'claude', optional: true }, prompt: 'slow optional' },
      ],
      spawn,
      () => {},
      { optionalGraceMs: 10 },
    )
    assert.deepEqual(log, ['required answered', 'optional stopped'])
    assert.deepEqual(
      results.map((a) => a.ok),
      [true, true, false],
    )
  })
})

describe('a round', () => {
  const one = reviewConfig({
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
  const input = {
    base: 'mb',
    head: 'h2',
    files: ['a.ts'],
    diff: 'D',
    records: '',
    range: roundRange(null, 'b', 'h2', 'mb', () => true),
  }
  const reviewerFirst = (prompt: string) => (prompt.split('\n')[0] as string).includes('Lens:')
  function ask(answer: (prompt: string) => string | Error): Ask {
    return async (questions) =>
      questions.map((q) => {
        const a = answer(q.prompt)
        return a instanceof Error
          ? { ok: false as const, error: a.message }
          : { ok: true as const, reply: { text: a, session: 's', cost: null, tokens: null } }
      })
  }

  test('the reply that showed the problem in #170: all thirteen lines read, none dropped', async () => {
    const reply = readFileSync(new URL('../fixtures/review-reply-decisions-170.txt', import.meta.url), 'utf8')
    assert.equal(unreadableFindings(reply), 0)
    const found = parseFindings(reply)
    assert.equal(found.length, 13)
    assert.deepEqual(
      found.slice(1, 2).map((f) => [f.path, f.line, f.what.endsWith('(also :34-37)')]),
      [['docs/adr/lntt-command.md', 24, true]],
    )
    assert.deepEqual(
      found.slice(-1).map((f) => [f.severity, f.path]),
      [['note', null]],
    )
    const result = await runRound(
      one,
      input,
      ask((p) => (reviewerFirst(p) ? reply : 'confirmed\nx')),
    )
    assert.deepEqual(result.failed, [])
    assert.deepEqual(result.partial, [])
    assert.equal(result.findings.length, 13)
  })

  test('runs the round on its Promise asks, its brief and its cited lines, and rejects with what any of them threw', async () => {
    const config = reviewConfig({
      delivery: {
        review: {
          reviewers: {
            decisions: { with: [] },
            tests: { with: [] },
            code: { with: [] },
            story: { brief: 'b.md', with: [{ kind: 'claude', model: 'haiku' }] },
          },
          verify: false,
        },
      },
    })
    const briefs: string[] = []
    const input = {
      base: 'mb',
      head: 'h',
      files: ['a.ts'],
      diff: 'D',
      records: '',
      range: roundRange(null, 'b', 'h', 'mb', () => true),
      readBrief: (path: string) => {
        briefs.push(path)
        return 'Tell the story of the change.'
      },
      cite: (path: string, line: number | null) => ({ text: `${path}:${line} reads x` }),
    }
    const ask: Ask = async (qs) => {
      await Promise.resolve()
      return qs.map((q) => ({
        ok: true as const,
        reply: {
          text: q.prompt.includes('Tell the story of the change.') ? '- [warning] a.ts:3 — w — a' : 'no findings',
          session: 's',
          cost: null,
          tokens: null,
        },
      }))
    }
    const result = await runRound(config, input, ask)
    assert.deepEqual(briefs, ['b.md'], 'the brief of the project lens is read through readBrief')
    assert.deepEqual(
      result.findings.map((f) => [f.id, f.foundBy[0]?.lens, f.path, f.line, f.cited]),
      [['f1', 'story', 'a.ts', 3, 'a.ts:3 reads x']],
    )
    const down = new Error('the agent is down')
    await assert.rejects(
      runRound(config, input, async () => {
        throw down
      }),
      (error) => error === down,
    )
    const unreadable = new Error('EACCES: b.md')
    const blocked = {
      ...input,
      readBrief: () => {
        throw unreadable
      },
    }
    await assert.rejects(runRound(config, blocked, ask), (error) => error === unreadable)
    const gone = new Error('EIO: a.ts')
    const uncited = {
      ...input,
      cite: () => {
        throw gone
      },
    }
    await assert.rejects(runRound(config, uncited, ask), (error) => error === gone)
  })
})
