/**
 * The faucet's grant lines, named once for the server that sends them (app/lib/faucet) and the onboarding card that
 * shows them. A line's name is its key in the grant's record: "gas", "token USDC", "stake GHO", and for an LP
 * "USDC / DAI · Uniswap v4 LP" (a Loop pool's venue reads "Uniswap v4 Loop"). Pure: no server or browser code.
 */

/** The card's summary rows, in the order the faucet sends them. */
export type GrantLineRow = "gas" | "tokens" | "positions"

export const tokenLineName = (symbol: string) => `token ${symbol}`
export const stakeLineName = (symbol: string) => `stake ${symbol}`
export const lpLineName = (pair: readonly [string, string], venue: string, loop: boolean) =>
  `${pair[0]} / ${pair[1]} · ${venue}${loop ? " Loop" : ""} LP`

/** The summary row a line belongs to. */
export function grantLineRow(line: string): GrantLineRow {
  if (line.endsWith(" LP") || line.startsWith("stake ")) return "positions"
  if (line.startsWith("token ")) return "tokens"
  return "gas"
}

/** True for a line a retry runs again when it failed: any line that sends something. */
export const isGrantLine = (step: string) =>
  step === "gas" || step.startsWith("token ") || step.startsWith("stake ") || step.endsWith(" LP")

/** Words of a pool id that name its AMM, hook or number, as in uni-v2-WETH-USDC or slip-USDC-USDT-cl1. */
const POOL_ID_WORD = /^(uni|univ\d+|v\d+|loop|slip|aero|cl\d+|\d+)$/

/** The two token symbols in a pool id, in its order, or null. */
export function poolIdSymbols(id: string): [string, string] | null {
  const parts = id.split(/[-/\s]+/).filter((part) => part && !POOL_ID_WORD.test(part))
  return parts.length === 2 ? [parts[0]!, parts[1]!] : null
}

/** How the card shows a line: its name, where it is (an LP's venue) and the tokens its icon shows. */
export interface GrantLineLabel {
  readonly name: string
  readonly venue?: string
  readonly symbols: readonly string[]
}

/** A line's label. `t` translates the few words that are not tokens or venues. Records from before keep reading well. */
export function grantLineLabel(line: string, t: (key: string) => string): GrantLineLabel {
  if (line === "gas") return { name: t("Test ETH"), symbols: ["ETH"] }
  if (line.startsWith("token ")) {
    const symbol = line.slice("token ".length)
    return { name: symbol, symbols: [symbol] }
  }
  if (line.startsWith("stake ")) {
    const symbol = line.slice("stake ".length)
    return { name: `${symbol} ${t("stake")}`, venue: "Umbrella", symbols: [symbol] }
  }
  const named = /^(\S+) \/ (\S+) · (.+) LP$/.exec(line)
  if (named) return { name: `${named[1]} / ${named[2]} LP`, venue: named[3]!, symbols: [named[1]!, named[2]!] }
  // Names of grants made before 21 Dec 2026: "Loop univ4-loop-USDC-DAI LP", "Loop LP", "Uniswap v3 LP", "Market 3-105 LP".
  const pool = /^Loop (.+) LP$/.exec(line)?.[1]
  const pair = pool ? poolIdSymbols(pool) : null
  if (pair) return { name: `${pair[0]} / ${pair[1]} LP`, venue: "Uniswap v4 Loop", symbols: pair }
  if (line === "Loop LP" || pool) return { name: t("Loop LP"), venue: "Uniswap v4", symbols: ["UNI"] }
  if (line.startsWith("Market ")) return { name: t("LP position"), symbols: ["UNI"] }
  if (line.endsWith(" LP")) return { name: t("LP position"), venue: line.slice(0, -" LP".length), symbols: ["UNI"] }
  return { name: line, symbols: [] }
}

/** Why a line did not arrive, in a few plain words the card shows (translated there); raw errors stay in the server's log. */
export const GRANT_REASONS = {
  stock: "Faucet is out of stock",
  busy: "Network is busy",
  waiting: "Still waiting for a block",
  refused: "The pool refused it",
  time: "Not sent yet",
  unlisted: "Not available now",
  other: "Did not go through",
} as const

export type GrantReason = (typeof GRANT_REASONS)[keyof typeof GRANT_REASONS]

const REASONS: ReadonlySet<string> = new Set(Object.values(GRANT_REASONS))

/**
 * The plain reason of a failed line's recorded detail. A record from before holds the raw error, which could carry the
 * RPC's address: it is turned into its reason, never shown.
 */
export function plainGrantReason(detail: string): GrantReason {
  if (REASONS.has(detail)) return detail as GrantReason
  if (/stock is|insufficient funds/i.test(detail)) return GRANT_REASONS.stock
  if (/timed out while waiting for transaction/i.test(detail)) return GRANT_REASONS.waiting
  if (/revert/i.test(detail)) return GRANT_REASONS.refused
  if (/\b429\b|too many requests|rate.?limit|request limit|timed? ?out|timeout|busy|unavailable|fetch failed|network|gateway|econn/i.test(detail)) return GRANT_REASONS.busy
  if (/in the manifest|market listed|not listed|no price|has no price/i.test(detail)) return GRANT_REASONS.unlisted
  return GRANT_REASONS.other
}
