import { assert, describe, it } from '@effect/vitest'
import { closingReferences, issueNumber } from './closing-references.ts'

describe('closingReferences', () => {
  it('every keyword form, in any case, with or without a colon, once each', () => {
    const body = [
      'Closes #1',
      'closed #2',
      'CLOSE #3',
      'Fixes: #4',
      'fixed #5, fix #6',
      'Resolves #7',
      'resolved o/r#8',
      'resolve #9',
      'fixes #1',
    ].join('\n')
    assert.deepStrictEqual(closingReferences(body), ['#1', '#2', '#3', '#4', '#5', '#6', '#7', 'o/r#8', '#9'])
  })

  it('no keyword, code and HTML comments do not count', () => {
    assert.deepStrictEqual(closingReferences('Refs #2\nsee #3\nprefixes #4'), [])
    assert.deepStrictEqual(closingReferences('Closes #1\n`Closes #2`\n```\nCloses #3\n```\n<!-- Closes #4 -->'), ['#1'])
    assert.deepStrictEqual(closingReferences(null), [])
  })
})

describe('closing references as issue URLs', () => {
  it('a full issue URL after the keyword counts, as owner/repo#N', () => {
    assert.deepStrictEqual(closingReferences('Closes https://github.com/LunetteOrg/starter/issues/31\nFixes #2'), [
      'LunetteOrg/starter#31',
      '#2',
    ])
    assert.deepStrictEqual(closingReferences('Closes https://github.com/o/r/pull/3'), [])
  })
})

describe('issueNumber', () => {
  it('issueNumber: this repo, in any case; another repo is not ours', () => {
    assert.strictEqual(issueNumber('#12', 'LunetteOrg/starter'), 12)
    assert.strictEqual(issueNumber('lunetteorg/Starter#12', 'LunetteOrg/starter'), 12)
    assert.strictEqual(issueNumber('LunetteOrg/other#12', 'LunetteOrg/starter'), null)
  })
})
