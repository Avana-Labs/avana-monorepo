import { CATEGORY_CHIPS, categorizeMarket } from "@/app/lib/markets/category"
import { formatBorrowPairLabel } from "@/app/lib/borrow-market-rows"
import { localizeFigureLabel } from "@/app/lib/currency/format"

type LendMarketMeta = {
  /** The asset's group as Earn's list files it ("Forex Based"), from the list's own chips. */
  category: string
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
  DAI: "Core",
  CRVUSD: "Core",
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

/**
 * One category source: an action names an asset's group as the Earn list groups it (`CATEGORY_CHIPS.lend`), so GHO is
 * "Forex Based" in both (it read "Stable" in the Deposit form, QA 22 Dec), then the catalog's market tier.
 */
function lendCategoryLabel(symbol: string): string {
  const id = categorizeMarket(symbol)
  return CATEGORY_CHIPS.lend.find((chip) => chip.id === id)?.label ?? id
}

export function getLendMarketMeta(symbol: string): LendMarketMeta {
  return { category: lendCategoryLabel(symbol), marketTier: marketTierOf(symbol), issuerHub: "Core" }
}

/** Dropdown sublabel: the Earn list's group and the market tier ("Forex Based · Prime"). */
export function formatLendMarketDropdownSublabel(symbol: string, t: Translate = asWritten) {
  const meta = getLendMarketMeta(symbol)
  return `${t(meta.category)} · ${t(meta.marketTier)}`
}

type Translate = (key: string) => string
const asWritten: Translate = (key) => key

/** A detail line's parts ("ETH Based · Liquid Staking", "v3 · 0.30%") in the viewer's language and digits. */
export function translateDetailLine(line: string, t: Translate): string {
  return line
    .split(" · ")
    .map((part) => localizeFigureLabel(t(part)))
    .join(" · ")
}

/** Position / review market line (e.g. "GHO · Forex Based · Prime"). */
export function formatLendMarketValueLabel(symbol: string, t: Translate = asWritten) {
  return `${symbol} · ${formatLendMarketDropdownSublabel(symbol, t)}`
}

/** A translation key and the values its placeholders take (each value translated in turn: "Full range"). */
export type LpDetailText = { key: string; vars?: Record<string, string> }

/** An LP's two lines: the pair alone, and what kind of pool it is, without the venue's name (its logo says it). */
export type LpPoolLabel = { pair: string; detail: LpDetailText | null }

const WEIGHTS = /^(\d{1,2}(?:\/\d{1,2})+)\s+/

/**
 * "WETH/AAVE" → "WETH / AAVE"; a trailing " LP" goes. The pair reads as the Borrow list, its pool page and search name it
 * (`formatBorrowPairLabel`: native ETH as WETH), so one pool never reads "weETH / ETH" here and "weETH / WETH" there (R2#18).
 */
function spacedPair(name: string): string {
  const bare = name.replace(/\s*\bLP$/i, "").trim()
  if (!bare.includes("/")) return bare
  return formatBorrowPairLabel({
    name: bare
      .split("/")
      .map((part) => part.trim())
      .filter(Boolean)
      .join(" / "),
  })
}

const FEE = /\d+(?:\.\d+)?%/

/** The pool's kind, as short as its venue allows: a Uniswap version, Aerodrome's Slipstream, Balancer's reCLAMM. */
function poolKind(place: string): string | null {
  const uniswap = place.match(/uniswap\s*(v\d)/)
  if (uniswap) return uniswap[1]!
  if (/slipstream/.test(place)) return "Slipstream"
  if (/reclamm/.test(place)) return "reCLAMM"
  if (/\bstable/.test(place)) return "Stable"
  if (/\bvolatile/.test(place)) return "Volatile"
  if (/\bcorrelated/.test(place)) return "Correlated"
  return null
}

/**
 * An LP's two lines, short enough never to be cut, the same on every Portfolio row and in every picker: the pair alone,
 * then the pool's kind and fee tier ("v3 · 0.30%", "Slipstream · 0.05%", "Stable · 0.05%"), or a weighted pool's
 * weights ("80/20 weighted", taken out of the name). The venue's logo stands for its name. On a Uniswap pool a band's
 * range takes the fee tier's place ("v3 · Full range"). `feeTier` may be any text that ends in the fee.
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
  const fee = feeTier?.match(FEE)?.[0] ?? null
  if (weights) return { pair, detail: { key: "{weights} weighted", vars: { weights } } }
  const kind = poolKind(place)
  if (kind && range && /uniswap/.test(place)) return { pair, detail: { key: "{version} · {range}", vars: { version: kind, range } } }
  if (kind && fee) return { pair, detail: { key: "{kind} · {fee}", vars: { kind, fee } } }
  if (kind) return { pair, detail: { key: kind } }
  if (range) return { pair, detail: { key: range } }
  // A fee alone is named (T12: "USDC / MSFTc" read a bare "0.05%").
  if (fee) return { pair, detail: { key: "{fee} fee", vars: { fee } } }
  return { pair, detail: null }
}

/** The pool detail line as text, in the viewer's language: the key translated, each placeholder's value too. */
export function formatLpPoolDetail(detail: LpDetailText | null, t: (key: string) => string): string {
  if (!detail) return ""
  return t(detail.key).replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = detail.vars?.[name]
    return value == null ? match : localizeFigureLabel(t(value))
  })
}
