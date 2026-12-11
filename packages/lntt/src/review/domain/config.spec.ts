import { assert, describe, it } from '@effect/vitest'
import * as Result from 'effect/Result'
import { reviewConfig } from '../../testing/review.ts'
import { LensWithoutBrief, lensApplies, reviewConfig as read, TEST_PATHS } from './config.ts'

describe('the configuration', () => {
  it('default: decisions on haiku, code and tests on sonnet, verified on sonnet for blockers and warnings', () => {
    assert.deepStrictEqual(reviewConfig({}), {
      reviewers: {
        decisions: { with: [{ kind: 'claude', model: 'haiku' }], brief: null, paths: [] },
        code: { with: [{ kind: 'claude', model: 'sonnet' }], brief: null, paths: [] },
        tests: { with: [{ kind: 'claude', model: 'sonnet' }], brief: null, paths: TEST_PATHS },
      },
      verify: { with: [{ kind: 'claude', model: 'sonnet' }], severities: ['blocker', 'warning'] },
      timeoutMinutes: 20,
      perProvider: 4,
      optionalGraceMinutes: 2,
      roundTimeoutMinutes: 60,
      maxRounds: 4,
      warningRounds: 2,
    })
  })

  it('read from delivery.review; a lens left out keeps its default, verify false turns it off', () => {
    const config = reviewConfig({
      delivery: {
        review: {
          reviewers: {
            code: {
              with: [
                { kind: 'claude', model: 'opus' },
                { kind: 'opencode', model: 'opencode/deepseek-v4.1-flash-free' },
              ],
            },
            story: {
              brief: '.claude/skills/story-check/SKILL.md',
              paths: ['packages/ui/**'],
              with: [{ kind: 'claude' }],
            },
          },
          verify: false,
          timeoutMinutes: 5,
          maxRounds: 7,
        },
      },
    })
    assert.deepStrictEqual(config.reviewers.decisions?.with, [{ kind: 'claude', model: 'haiku' }])
    assert.strictEqual(config.reviewers.code?.with.length, 2)
    assert.deepStrictEqual(config.reviewers.story, {
      with: [{ kind: 'claude' }],
      brief: '.claude/skills/story-check/SKILL.md',
      paths: ['packages/ui/**'],
    })
    assert.strictEqual(config.verify, null)
    assert.strictEqual(config.timeoutMinutes, 5)
    assert.strictEqual(config.maxRounds, 7)
  })

  it('a lens of the project needs its brief; a lens with no agents is off', () => {
    const refused = read({ delivery: { review: { reviewers: { story: { with: [{ kind: 'claude' }] } } } } })
    assert.deepStrictEqual(refused, Result.fail(new LensWithoutBrief({ lens: 'story' })))
    assert.match(new LensWithoutBrief({ lens: 'story' }).message, /story.*brief/)
    const off = reviewConfig({ delivery: { review: { reviewers: { tests: { with: [] } } } } })
    assert.strictEqual(off.reviewers.tests, undefined)
  })

  it('a lens runs only when the diff touches its paths', () => {
    assert.strictEqual(lensApplies({ with: [], brief: null, paths: [] }, ['a.md']), true)
    assert.strictEqual(lensApplies({ with: [], brief: null, paths: TEST_PATHS }, ['src/a.ts']), false)
    assert.strictEqual(lensApplies({ with: [], brief: null, paths: TEST_PATHS }, ['src/a.ts', 'test/a.test.ts']), true)
    assert.strictEqual(
      lensApplies({ with: [], brief: null, paths: ['packages/ui/**'] }, ['packages/ui/src/b.tsx']),
      true,
    )
  })

  it('warningRounds is read from delivery.review, and is 2 by default', () => {
    assert.strictEqual(reviewConfig({}).warningRounds, 2)
    assert.strictEqual(reviewConfig({ delivery: { review: { warningRounds: 5 } } }).warningRounds, 5)
  })
})
