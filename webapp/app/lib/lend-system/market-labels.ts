import { isStableSymbol } from "@/app/lib/tokens/stable-symbols"

type LendMarketMeta = {
  hubBucket: "Stable" | "Volatile"
  marketTier: string
  issuerHub: string
}

/**
 * Each Lend asset's market, as the Lend catalog names it (sandbox/app/lib/data/catalog/lend: ETH and BTC "Native",
 * stETH "Liquid Staking", GHO "Prime", …). Kept here, not imported, so the Lend card does not load the Sandbox catalog;
 * market-tiers.test.ts checks every catalog asset against it. Since becd753 ran Sandbox's Lend on this card, every
 * market read "Core" (A12, Josue 3 Dec 2026: ETH said "Native" before).
 */
export const LEND_MARKET_TIERS: Readonly<Record<string, string>> = {
  USDC: "Core",
  USDT: "Core",
  EURC: "Core",
  FRXUSD: "Stable",
  GHO: "Prime",
  USDG: "Stable",
  RLUSD: "Stable",
  ETH: "Native",
  STETH: "Liquid Staking",
  WSTETH: "Liquid Staking",
  CBETH: "Liquid Staking",
  RETH: "Liquid Staking",
  WEETH: "Liquid Restaking",
  BTC: "Native",
  WBTC: "Wrapped",
  CBBTC: "Wrapped",
  AAVE: "Governance",
  UNI: "Governance",
  CRV: "Governance",
  LDO: "Governance",
  BAL: "Governance",
  GNO: "Governance",
  AERO: "Governance",
  ARB: "Governance",
  OP: "Governance",
  NVDA: "Stocks",
  SPCX: "Stocks",
  AAPL: "Stocks",
  META: "Stocks",
  GOOGL: "Stocks",
  TSLA: "Stocks",
}

/** An asset's market tier; "Core" for an asset the catalog does not list. */
function marketTierOf(symbol: string): string {
  return LEND_MARKET_TIERS[symbol.toUpperCase()] ?? "Core"
}

export function getLendMarketMeta(symbol: string): LendMarketMeta {
  return { hubBucket: isStableSymbol(symbol) ? "Stable" : "Volatile", marketTier: marketTierOf(symbol), issuerHub: "Core" }
}

/** Dropdown sublabel aligned with lend page hub filters (Stable / Volatile). */
export function formatLendMarketDropdownSublabel(symbol: string) {
  const meta = getLendMarketMeta(symbol)
  return `${meta.hubBucket} · ${meta.marketTier}`
}

/** Position / review market line (e.g. "ETH · Volatile · Native"). */
export function formatLendMarketValueLabel(symbol: string) {
  const meta = getLendMarketMeta(symbol)
  return `${symbol} · ${meta.hubBucket} · ${meta.marketTier}`
}

/** A translation key and the values its placeholders take (each value translated in turn: "Full range"). */
export type LpDetailText = { key: string; vars?: Record<string, string> }

/** An LP's two lines: the pair alone, and what kind of pool it is, without the venue's name (its logo says it). */
export type LpPoolLabel = { pair: string; detail: LpDetailText | null }

const WEIGHTS = /^(\d{1,2}(?:\/\d{1,2})+)\s+/

/** "WETH/AAVE" → "WETH / AAVE"; a trailing " LP" goes. */
function spacedPair(name: string): string {
  const bare = name.replace(/\s*\bLP$/i, "").trim()
  if (!bare.includes("/")) return bare
  return bare
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" / ")
}

/**
 * An LP's pair and pool detail from its market's name, venue and fee tier: "v4 · 0.01% fee tier" on Uniswap, the
 * weights ("80/20 weighted", taken out of the name) on a Balancer weighted pool, "Stable pool" or "Volatile pool" where
 * the venue names one, else the fee tier, else nothing. On a Uniswap pool a band's range takes the fee tier's place.
 */
export function lpPoolLabel({
  name,
  venue,
  feeTier,
  range,
}: {
  name: string
  venue: string | null | undefined
  feeTier?: string | null
  /** The band's range, as its English translation key ("Full range", "Custom range"). */
  range?: string | null
}): LpPoolLabel {
  const weights = name.trim().match(WEIGHTS)?.[1]
  const pair = spacedPair(weights ? name.trim().slice(weights.length).trim() : name)
  const place = (venue ?? "").toLowerCase()
  const fee = feeTier?.trim() || null
  if (weights) return { pair, detail: { key: "{weights} weighted", vars: { weights } } }
  const uniswap = place.match(/uniswap\s*(v\d)/)
  if (uniswap) {
    const version = uniswap[1]!
    if (range) return { pair, detail: { key: "{version} · {range}", vars: { version, range } } }
    if (fee) return { pair, detail: { key: "{version} · {fee} fee tier", vars: { version, fee } } }
    return { pair, detail: { key: "{version}", vars: { version } } }
  }
  if (/\bstable/.test(place)) return { pair, detail: { key: "Stable pool" } }
  if (/\bvolatile/.test(place)) return { pair, detail: { key: "Volatile pool" } }
  if (/\bcorrelated/.test(place)) return { pair, detail: { key: "Correlated pool" } }
  if (range) return { pair, detail: { key: range } }
  if (fee) return { pair, detail: { key: "{fee} fee tier", vars: { fee } } }
  return { pair, detail: null }
}

/** The pool detail line as text, in the viewer's language: the key translated, each placeholder's value too. */
export function formatLpPoolDetail(detail: LpDetailText | null, t: (key: string) => string): string {
  if (!detail) return ""
  return t(detail.key).replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = detail.vars?.[name]
    return value == null ? match : t(value)
  })
}
