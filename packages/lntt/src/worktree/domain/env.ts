// What `lntt env` gives a workspace: its slot (./slots.ts) and a port for each base port the
// project declares in `local.ports`, so that several workspaces run the same app at once and any
// technology reads them as environment variables. `{ web: 3000 }` gives PORT_WEB=3020 in slot 2.

// Each slot moves every base port this far.
export const SLOT_STEP = 10
const MAX_PORT = 65_535

export type EnvVars = ReadonlyArray<readonly [name: string, value: number]>

// The base ports of `local.ports`, by name; none when the project declares none. The schema checks
// the names and the ranges (`lntt validate`).
export function localPorts(config: Record<string, unknown>): Record<string, number> {
  const local = config.local as { ports?: Record<string, number> } | undefined
  return local?.ports ?? {}
}

// LNTT_SLOT, then PORT_<NAME> for each base port, by name. A port past 65535 is an error: the
// slot is too high for that base.
export function envOf(slot: number, ports: Record<string, number>): EnvVars {
  const vars: [string, number][] = [['LNTT_SLOT', slot]]
  for (const name of Object.keys(ports).sort()) {
    const port = (ports[name] as number) + SLOT_STEP * slot
    if (port > MAX_PORT) {
      throw new Error(
        `local.ports.${name} (${ports[name]}) gives ${port} in slot ${slot}, past ${MAX_PORT}: lower the base port`,
      )
    }
    vars.push([`PORT_${name.toUpperCase()}`, port])
  }
  return vars
}

// One NAME=value line each, as dotenv files, `node --env-file` and `docker --env-file` read them.
export function dotenv(vars: EnvVars): string {
  return vars.map(([name, value]) => `${name}=${value}\n`).join('')
}

// The variables as one JSON object, in the same order.
export function envDocument(vars: EnvVars): Record<string, number> {
  return Object.fromEntries(vars)
}
