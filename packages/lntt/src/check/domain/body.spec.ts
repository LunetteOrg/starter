import { assert, describe, it } from '@effect/vitest'
import { retrospectiveBlock, retrospectiveRules } from '../../pull-request/domain/retrospective.ts'
import { retrospectiveResults, templatePath, templateResult } from './body.ts'

describe('the body of a pull request', () => {
  const data = {}
  const block = retrospectiveBlock(retrospectiveRules(data))

  it('with no body given, the retrospective is NOT RUN; a body with every label filled passes', () => {
    assert.strictEqual(retrospectiveResults({ data })[0]?.status, 'NOT RUN')
    const filled = block.replace(/:\*\*.*$/gm, ':** none')
    assert.strictEqual(retrospectiveResults({ data, body: { text: filled, from: 'stdin' } })[0]?.status, 'PASS')
  })

  it('the template holds the block lntt pr block prints; one edited fails, none is NOT RUN', () => {
    assert.strictEqual(templatePath({}), '.github/pull_request_template.md')
    assert.strictEqual(templatePath({ delivery: { pullRequest: { template: 'docs/pr.md' } } }), 'docs/pr.md')
    assert.strictEqual(templateResult('t.md', null, data).status, 'NOT RUN')
    assert.strictEqual(templateResult('t.md', `## Why\n\n${block.replaceAll('\n', '\r\n')}`, data).status, 'PASS')
    const edited = templateResult('t.md', block.replace(/\*\*[^*]+\*\*/, '**Other:**'), data)
    assert.strictEqual(edited.status, 'FAIL')
    assert.match(edited.message, /differs from the configuration/)
  })
})
