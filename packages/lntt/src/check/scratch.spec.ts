import { assert, describe, it } from '@effect/vitest'
import { testEnv } from './scratch.ts'

describe('the environment of a test command', () => {
  it('the tests start without what makes a nested node --test a child of the one that runs lntt', () => {
    assert.deepStrictEqual(testEnv({ PATH: '/bin', NODE_TEST_CONTEXT: 'child', NODE_TEST_X: '1' }), {
      PATH: '/bin',
      FORCE_COLOR: '0',
      NO_COLOR: '1',
    })
  })
})
