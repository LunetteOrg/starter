import { assert, describe, it } from '@effect/vitest'
import { dotenv, envDocument, envOf, localPorts } from './env.ts'

describe('the environment of a workspace', () => {
  it('the base ports of local.ports, none when the project declares none', () => {
    assert.deepStrictEqual(localPorts({ local: { ports: { web: 3000 } } }), { web: 3000 })
    assert.deepStrictEqual(localPorts({ local: {} }), {})
    assert.deepStrictEqual(localPorts({}), {})
  })

  it('LNTT_SLOT, then each base port moved by ten per slot, by name', () => {
    const vars = envOf(2, { web: 3000, api_admin: 4000 })
    assert.deepStrictEqual(vars, [
      ['LNTT_SLOT', 2],
      ['PORT_API_ADMIN', 4020],
      ['PORT_WEB', 3020],
    ])
    assert.strictEqual(dotenv(vars), 'LNTT_SLOT=2\nPORT_API_ADMIN=4020\nPORT_WEB=3020\n')
    assert.deepStrictEqual(envDocument(vars), { LNTT_SLOT: 2, PORT_API_ADMIN: 4020, PORT_WEB: 3020 })
  })

  it('the main checkout, slot 0, has the base ports themselves', () => {
    assert.strictEqual(dotenv(envOf(0, { web: 3000 })), 'LNTT_SLOT=0\nPORT_WEB=3000\n')
  })

  it('a port past 65535 is an error that names the base', () => {
    assert.strictEqual(envOf(3, { web: 65_505 }).at(-1)?.[1], 65_535)
    assert.throws(
      () => envOf(4, { web: 65_505 }),
      /^local\.ports\.web \(65505\) gives 65545 in slot 4, past 65535: lower the base port$/,
    )
  })
})
