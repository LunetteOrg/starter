import { assert, describe, it } from '@effect/vitest'
import { project, scope } from '../../testing/check.ts'
import { recordMissing, rules } from './rules.ts'
import { memoryTree, type Tree } from './tree.ts'

const ROOT = '/repo'

describe('lntt check tests rules', () => {
  it('finds what a rule forbids, cites what the suite already asserts, fails a rule whose record is gone', () => {
    const { texts, data } = project('defects')
    const results = rules(scope(texts, data))
    assert.deepStrictEqual(
      results.filter((x) => x.status === 'FAIL').map((x) => `${x.path}:${x.line}`),
      ['test/unit/mocks.test.ts:4', 'null:null'],
    )
    const mock = results.find((x) => x.path === 'test/unit/mocks.test.ts')
    assert.match(
      mock?.message ?? '',
      /rule module-mock \(docs\/adr\/test\.md#3-no-module-mocks\): no module-level vi\.mock/,
    )
    const cited = results.find((x) => x.status === 'INFO')
    assert.strictEqual(cited?.path, 'test/unit/waits.arch.test.ts')
    assert.match(
      cited?.message ?? '',
      /rule bare-wait .* is asserted by test\/unit\/waits\.arch\.test\.ts: not checked again/,
    )
    // waiting.test.ts holds the pattern bare-wait forbids, and the rule is not run on it
    assert.ok(!results.some((x) => x.path === 'test/unit/waiting.test.ts'))
    assert.match(results.map((x) => x.message).join('\n'), /orphan-record .*the record behind the rule is not there/)
  })

  it('the heading of an anchor has to be in the record', () => {
    const { texts, data } = project('defects')
    const messages = (record: string) =>
      rules(scope({ ...texts, 'docs/adr/test.md': record }, data))
        .map((x) => x.message)
        .join('\n')
    assert.match(messages('# Tests\n\n## 4. Waits\n'), /module-mock .*the record has no heading #3-no-module-mocks/)
    assert.notMatch(messages('# Tests\n\n## 3. No module mocks\n\n## 4. Waits\n'), /no heading/)
  })

  it('an anchor is a file, or a file and a heading in any case, a repeat numbered, a fence no heading', () => {
    const record =
      '# Tests\n\n## 3. No module mocks\n\n## Waits\n\n## Waits\n\n```\n# Not a heading\n```\n\n## After a fence\n\n~~~\n# Tilde\n```\n# Mixed\n~~~\n\n````\n```\n# Long\n```js\n# Info\n````\n\n## A [link heading](http://x) ##\n\n## no_module_mocks\n\n  ## Indented\n\n```code``` is a paragraph\n\n## After a paragraph\n\n  ```\n# Indented fence\n  ```\n\n  ````\n  ```\n# Closes only on a long enough run\n  ```js\n# Info\n  ````\n\n## Last\n\n    ## Code block\n\n##\n\n##\n\n  ````\n    ```` \n# Four spaces do not close\n  ```` \n\n## Closed with trailing space\n\n## Before an open fence\n\n```\n# Never closed\n'
    const tree: Tree = memoryTree(ROOT, { 'docs/adr/test.md': record, 'docs/adr/other.md': '# Other\n' })
    const anchors: Record<string, boolean> = {
      'docs/adr/test.md': true,
      'docs/adr/test.md#': true,
      'docs/adr/test.md#3-No-Module-Mocks': true,
      'docs/adr/test.md#waits-1': true,
      'docs/adr/test.md#after-a-fence': true,
      'docs/adr/test.md#no_module_mocks': true,
      'docs/adr/test.md#tilde': false,
      'docs/adr/test.md#mixed': false,
      'docs/adr/test.md#long': false,
      'docs/adr/test.md#info': false,
      'docs/adr/test.md#before-an-open-fence': true,
      'docs/adr/test.md#never-closed': false,
      'docs/adr/test.md#indented': true,
      'docs/adr/test.md#after-a-paragraph': true,
      'docs/adr/test.md#indented-fence': false,
      'docs/adr/test.md#closes-only-on-a-long-enough-run': false,
      'docs/adr/test.md#last': true,
      'docs/adr/test.md#code-block': false,
      'docs/adr/test.md#-1': true,
      'docs/adr/test.md#four-spaces-do-not-close': false,
      'docs/adr/test.md#closed-with-trailing-space': true,
      'docs/adr/test.md#waits#1': false,
      'docs/adr/test.md#a-link-heading': true,
      'docs/adr/test.md#waits-2': false,
      'docs/adr/test.md#not-a-heading': false,
      'docs/adr/test.md#100%': false,
      'docs/adr': false,
    }
    for (const [anchor, ok] of Object.entries(anchors)) {
      assert.strictEqual(recordMissing(tree, anchor) === null, ok, anchor)
    }
    // A malformed escape in a fragment is a missing heading, never an exception.
    assert.match(recordMissing(tree, 'docs/adr/other.md#100%') ?? '', /no heading #100%/)
  })
})
