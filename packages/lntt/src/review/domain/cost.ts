// What the rounds of a branch cost, as their agents reported it.

// The cost of one round, as its agents reported it: the round's number and the head it
// read; its tokens and USD summed, null when no agent reported any; the agents (their
// labels) whose answer reported no tokens or no USD, a failed answer among them.
export interface RoundCost {
  round: number
  head: string
  tokens: number | null
  usd: number | null
  noTokens: string[]
  noUsd: string[]
}

export function formatTokens(n: number | null): string {
  if (n === null) return ''
  if (n < 1000) return `${n} tokens`
  if (n < 1_000_000) return `${Math.round(n / 100) / 10}k tokens`.replace('.0k', 'k')
  return `${Math.round(n / 100_000) / 10}M tokens`.replace('.0M', 'M')
}

export interface ReviewCost {
  rounds: number
  tokens: number | null
  usd: number | null
  // The rounds with an agent that reported no tokens, or no USD.
  noTokens: number[]
  noUsd: number[]
  // The rounds the branch ran with no entry: a state saved before the rounds were kept.
  unrecorded: number[]
  // The line the pull request's Review cost takes, e.g.
  // `2 rounds, 412k tokens, 1.23 USD; no USD: round 2 (opencode opencode/x)`.
  line: string
}

// The branch's total: the exact sums, and the line with the tokens rounded as the progress
// shows them and the USD to the cent. A sum no round reported is `no tokens`, `no USD`.
// `ran`: the rounds a state saved before `rounds` existed ran, named with no entry at all.
export function reviewCost(rounds: RoundCost[], ran = 0): ReviewCost {
  const sum = (values: (number | null)[]) =>
    values.reduce<number | null>((total, v) => (v === null ? total : (total ?? 0) + v), null)
  const tokens = sum(rounds.map((r) => r.tokens))
  const total = sum(rounds.map((r) => r.usd))
  const usd = total === null ? null : Math.round(total * 1e6) / 1e6
  const noTokens = rounds.filter((r) => r.noTokens.length > 0)
  const noUsd = rounds.filter((r) => r.noUsd.length > 0)
  // Round numbers go up by one for each round that read files: a gap is a round not kept.
  const kept = new Set(rounds.map((r) => r.round))
  const last = Math.max(ran, ...kept)
  const unrecorded = Array.from({ length: last }, (_, i) => i + 1).filter((n) => !kept.has(n))
  const which = (word: string, listed: RoundCost[], agents: (r: RoundCost) => string[]) =>
    listed.length === 0
      ? ''
      : `; no ${word}: ${listed.map((r) => `round ${r.round} (${agents(r).join(', ')})`).join(', ')}`
  const line =
    (rounds.length === 0
      ? 'no rounds'
      : `${rounds.length} ${rounds.length === 1 ? 'round' : 'rounds'}, ${tokens === null ? 'no tokens' : formatTokens(tokens)}, ${usd === null ? 'no USD' : `${usd.toFixed(2)} USD`}` +
        which('tokens', noTokens, (r) => r.noTokens) +
        which('USD', noUsd, (r) => r.noUsd)) +
    (unrecorded.length === 0
      ? ''
      : `; not recorded: ${unrecorded.length === 1 ? 'round' : 'rounds'} ${unrecorded.join(', ')}`)
  return {
    rounds: rounds.length,
    tokens,
    usd,
    noTokens: noTokens.map((r) => r.round),
    noUsd: noUsd.map((r) => r.round),
    unrecorded,
    line,
  }
}
