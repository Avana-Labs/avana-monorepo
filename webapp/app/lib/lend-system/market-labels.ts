import { CATEGORY_CHIPS, categorizeMarket } from "@/app/lib/markets/category"
import { formatBorrowPairLabel } from "@/app/lib/borrow-market-rows"
import { localizeFigureLabel } from "@/app/lib/currency/format"

type LendMarketMeta = {
  category: string
  marketTier: string
  issuerHub: string
}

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

function marketTierOf(symbol: string): string {
  return LEND_MARKET_TIERS[symbol.toUpperCase()] ?? "Core"
}

function lendCategoryLabel(symbol: string): string {
  const id = categorizeMarket(symbol)
  return CATEGORY_CHIPS.lend.find((chip) => chip.id === id)?.label ?? id
}

export function getLendMarketMeta(symbol: string): LendMarketMeta {
  return { category: lendCategoryLabel(symbol), marketTier: marketTierOf(symbol), issuerHub: "Core" }
}

export function formatLendMarketDropdownSublabel(symbol: string, t: Translate = asWritten) {
  const meta = getLendMarketMeta(symbol)
  return `${t(meta.category)} · ${t(meta.marketTier)}`
}

type Translate = (key: string) => string
const asWritten: Translate = (key) => key

export function translateDetailLine(line: string, t: Translate): string {
  return line
    .split(" · ")
    .map((part) => localizeFigureLabel(t(part)))
    .join(" · ")
}

export function formatLendMarketValueLabel(symbol: string, t: Translate = asWritten) {
  return `${symbol} · ${formatLendMarketDropdownSublabel(symbol, t)}`
}

export type LpDetailText = { key: string; vars?: Record<string, string> }

export type LpPoolLabel = { pair: string; detail: LpDetailText | null }

const WEIGHTS = /^(\d{1,2}(?:\/\d{1,2})+)\s+/

/** The pair reads as the Borrow list, its pool page and search name it (`formatBorrowPairLabel`: native ETH as WETH), so one pool never reads "weETH / ETH" here and "weETH / WETH" there. */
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

/** An LP's two lines, short enough never to be cut, the same on every Portfolio row and in every picker: the pair alone, then the pool's kind and fee tier ("v3 · 0.30%", "Slipstream · 0.05%", "Stable · 0.05%"), or a weighted pool's weights ("80/20 weighted", taken out of the name). */
export function lpPoolLabel({
  name,
  venue,
  feeTier,
  range,
}: {
  name: string
  venue: string | null | undefined
  feeTier?: string | null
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
  if (fee) return { pair, detail: { key: "{fee} fee", vars: { fee } } }
  return { pair, detail: null }
}

export function formatLpPoolDetail(detail: LpDetailText | null, t: (key: string) => string): string {
  if (!detail) return ""
  return t(detail.key).replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = detail.vars?.[name]
    return value == null ? match : localizeFigureLabel(t(value))
  })
}
