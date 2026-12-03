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
